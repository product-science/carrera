# Settings
PROJECT_ID="decentralized-ai"
REGION="us-central1"
REPO="carrera"
CARRERA_LOCAL_PATH="../."

# Build & push API with :$GIT_SHA (optionally also :latest)
GIT_SHA="$(git -C "$CARRERA_LOCAL_PATH" rev-parse --short=12 HEAD 2>/dev/null || echo dev)"
API_IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPO}/gonka-proxy"
API_IMAGE_WITH_SHA="${API_IMAGE}:${GIT_SHA}"
API_IMAGE_WITH_LATEST="${API_IMAGE}:latest"
RUN_SA_NAME="carrera-run"
RUN_SA_EMAIL="${RUN_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"

# Ensure repository exists before building
gcloud artifacts repositories create "$REPO" \
  --repository-format=docker \
  --location="$REGION" \
  --description="Carrera images" \
  --project "$PROJECT_ID" || true

# Ensure Cloud Run runtime service account exists and has required roles
gcloud iam service-accounts create "$RUN_SA_NAME" \
  --project "$PROJECT_ID" \
  --display-name "Carrera Cloud Run runtime" || true
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member "serviceAccount:${RUN_SA_EMAIL}" \
  --role "roles/secretmanager.secretAccessor" >/dev/null
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member "serviceAccount:${RUN_SA_EMAIL}" \
  --role "roles/artifactregistry.reader" >/dev/null

echo "Building API image: $API_IMAGE"
gcloud builds submit "$CARRERA_LOCAL_PATH/gonka-proxy" \
  --project "$PROJECT_ID" \
  --tag "$API_IMAGE_WITH_LATEST"

# Resolve digest for latest and ensure SHA tag points to that digest
FQ_API_DIGEST=$(gcloud artifacts docker images describe "$API_IMAGE_WITH_LATEST" \
  --project "$PROJECT_ID" \
  --format='value(image_summary.fully_qualified_digest)')
gcloud artifacts docker tags add "$FQ_API_DIGEST" "$GIT_SHA" --project "$PROJECT_ID" || true

# Deploy API by digest
gcloud run deploy carrera-api \
  --project "$PROJECT_ID" \
  --region "$REGION" \
  --service-account "$RUN_SA_EMAIL" \
  --image "$FQ_API_DIGEST" \
  --allow-unauthenticated \
  --set-secrets=GONKA_PRIVATE_KEY=carrera_gonka_private_key:latest,NODE_URL=carrera_client_node_url:latest \
  --set-env-vars=ALLOWED_ORIGINS="https://carrera.gonka.ai"

# Test the deployment:
SERVICE_URL="https://carrera-api-552613898602.us-central1.run.app"
curl -sS "${SERVICE_URL}/v1/chat/completions" \
  -H "Content-Type: application/json" \
  -d '{
        "model": "Qwen/Qwen3-235B-A22B-Instruct-2507-FP8",
        "temperature": 0.8,
        "messages": [
          { "role": "user", "content": "Write a single word: \"pong\"!" }
        ]
      }'

# Build & push Web with :$GIT_SHA (optionally also :latest)
WEB_IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPO}/carrera-web"
WEB_IMAGE_WITH_SHA="${WEB_IMAGE}:${GIT_SHA}"
WEB_IMAGE_WITH_LATEST="${WEB_IMAGE}:latest"
gcloud builds submit "$CARRERA_LOCAL_PATH/web" \
  --project "$PROJECT_ID" \
  --config "$CARRERA_LOCAL_PATH/web/cloudbuild.yaml" \
  --substitutions _VITE_DEFAULT_API_BASE_URL="https://api.carrera.gonka.ai/v1",_REGION="$REGION",_REPO="$REPO",_SHA="$GIT_SHA"

# Resolve digest for latest and ensure SHA tag points to that digest
FQ_WEB_DIGEST=$(gcloud artifacts docker images describe "$WEB_IMAGE_WITH_LATEST" \
  --project "$PROJECT_ID" \
  --format='value(image_summary.fully_qualified_digest)')
gcloud artifacts docker tags add "$FQ_WEB_DIGEST" "$WEB_IMAGE_WITH_SHA" --project "$PROJECT_ID" || true

# Deploy Web by digest
gcloud run deploy carrera-web \
  --project "$PROJECT_ID" \
  --region "$REGION" \
  --image "$FQ_WEB_DIGEST" \
  --allow-unauthenticated

# Create/ensure domain mappings (idempotent)
gcloud run domain-mappings create \
  --project "$PROJECT_ID" \
  --region "$REGION" \
  --service carrera-web \
  --domain carrera.gonka.ai || true

gcloud run domain-mappings create \
  --project "$PROJECT_ID" \
  --region "$REGION" \
  --service carrera-api \
  --domain api.carrera.gonka.ai || true
