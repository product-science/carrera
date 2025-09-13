import { useEffect, useMemo, useState } from "react";
import { chatOnce, type ChatMsg } from "./llmClient";
import { getDefaultSettings, loadSettings, saveSettings, type Settings } from "./settings";
import "./index.css"; // optional styling

type Exercise = {
  type: string;
  text: string;
  answer: string;
  instructions: string;
  difficulty: string;
};

type GradingResult = {
  status: "pass" | "fail";
  explanation: string;
};

// Best-effort JSON extractor to tolerate models that wrap output in prose or code fences
function extractJsonObject<TExpected>(raw: string): TExpected {
  const trimmed = String(raw ?? "").trim();

  // Strip markdown code fences if present
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fence ? fence[1] : trimmed;

  const tryParse = (s: string) => {
    try {
      return JSON.parse(s) as TExpected;
    } catch {
      return undefined;
    }
  };

  const direct = tryParse(candidate);
  if (direct) return direct;

  // Heuristic: parse the first {...} block
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start !== -1 && end !== -1 && end > start) {
    const block = candidate.slice(start, end + 1);
    const parsed = tryParse(block);
    if (parsed) return parsed;
  }

  throw new Error("Failed to parse JSON from model response.");
}

export default function App() {
  const [s, setS] = useState<Settings>(() => loadSettings());
  const [busy, setBusy] = useState(false);
  const [ping, setPing] = useState<string>("");
  const [showSettings, setShowSettings] = useState(false);
  
  // Exercise state
  const [exercise, setExercise] = useState<Exercise | null>(null);
  const [userAnswer, setUserAnswer] = useState("");
  const [gradingResult, setGradingResult] = useState<GradingResult | null>(null);
  const [exerciseStep, setExerciseStep] = useState<"start" | "fill" | "graded">("start");
  
  const canCall = useMemo(() => !!s.baseUrl && !!s.model, [s]);

  useEffect(() => saveSettings(s), [s]);

  async function handlePing() {
    if (!canCall) return;
    setBusy(true);
    setPing("");
    try {
      const { text } = await chatOnce(s, [
        { role: "user", content: 'Reply with the single word: "pong".' },
      ]);
      setPing(text.trim());
    } catch (e: any) {
      setPing(e.message || String(e));
    } finally {
      setBusy(false);
    }
  }

  async function generateExercise() {
    if (!canCall) return;
    setBusy(true);
    setExercise(null);
    setUserAnswer("");
    setGradingResult(null);
    
    try {
      const sys: ChatMsg = {
        role: "system",
        content: `You are a Spanish language teacher creating engaging exercises.
Output STRICT JSON only (no prose, no code fences). The object must have exactly these keys:
{
  "type": "cloze",
  "text": "<Spanish sentence with EXACTLY ONE blank marked as ____>",
  "answer": "<the single correct answer for the blank>",
  "instructions": "<clear instruction>",
  "difficulty": "beginner|intermediate|advanced"
}

Content policy:
- Use natural, everyday contexts.
- One blank only (use the exact token ____ in the sentence).
- Keep the sentence 8–20 words.
- Spanish only in text; English allowed in instructions.
- Vary focus: ser/estar, preterite vs imperfect, subjunctive, por/para, agreement, common prepositions, core vocabulary.`
      };
      
      // Few-shot examples
      const exUser1: ChatMsg = { role: "user", content: "Example: Generate a Spanish cloze exercise for practice." };
      const exAssistant1: ChatMsg = { role: "assistant", content: JSON.stringify({
        type: "cloze",
        text: "Ayer mi hermano ____ (ir) al médico porque se sentía mal.",
        answer: "fue",
        instructions: "Fill the blank with the correct preterite form of 'ir'.",
        difficulty: "intermediate"
      }) };
      const exUser2: ChatMsg = { role: "user", content: "Example: Another one." };
      const exAssistant2: ChatMsg = { role: "assistant", content: JSON.stringify({
        type: "cloze",
        text: "Ojalá que Marta ____ (venir) mañana a la reunión.",
        answer: "venga",
        instructions: "Use the present subjunctive of 'venir'.",
        difficulty: "advanced"
      }) };
      // Important: keep this phrasing for mock mode detection
      const user: ChatMsg = { role: "user", content: "Generate a Spanish cloze exercise for practice. Output JSON only." };
      
      const { text } = await chatOnce(s, [sys, exUser1, exAssistant1, exUser2, exAssistant2, user]);
      
      try {
        const exerciseData = extractJsonObject<Exercise>(text);
        setExercise(exerciseData);
        setExerciseStep("fill");
      } catch (parseError) {
        throw new Error("Failed to parse exercise data. Please try again.");
      }
    } catch (e: any) {
      alert(e.message || String(e));
    } finally {
      setBusy(false);
    }
  }

  async function gradeExercise() {
    if (!canCall || !exercise || !userAnswer.trim()) return;
    setBusy(true);
    
    try {
      const sys: ChatMsg = {
        role: "system",
        content: `You are a Spanish teacher grading exercises.
Output STRICT JSON only (no prose, no code fences). Use exactly one of:
{ "status": "pass", "explanation": "" }
{ "status": "fail", "explanation": "Brief reason and the correct answer" }

Grading policy:
- Be generous with minor typos and reasonable synonyms.
- For grammar, prioritize core concept correctness over accents.
- Accept equivalent forms when appropriate (e.g., estar vs ser where context allows), but explain briefly.`
      };
      
      // Few-shot examples for grading
      const gUser1: ChatMsg = { role: "user", content: `Exercise: "Ayer ____ (ir) al mercado"\nCorrect answer: "fui"\nStudent answer: "fue"\nInstructions: "Fill with the correct preterite form of 'ir'"\nGrade this answer and provide feedback.` };
      const gAssistant1: ChatMsg = { role: "assistant", content: JSON.stringify({ status: "fail", explanation: "'Fue' is third person. Use first person preterite 'fui'." }) };
      const gUser2: ChatMsg = { role: "user", content: `Exercise: "Ella ____ muy feliz hoy"\nCorrect answer: "está"\nStudent answer: "esta"\nInstructions: "Choose between 'ser' and 'estar' and add accents"\nGrade this answer and provide feedback.` };
      const gAssistant2: ChatMsg = { role: "assistant", content: JSON.stringify({ status: "pass", explanation: "Accept minor missing accent; concept is correct." }) };

      const user: ChatMsg = {
        role: "user",
        content: `Exercise: "${exercise.text}"
Correct answer: "${exercise.answer}"
Student answer: "${userAnswer.trim()}"
Instructions: "${exercise.instructions}"

Grade this answer. Output JSON only.`
      };
      
      const { text } = await chatOnce(s, [sys, gUser1, gAssistant1, gUser2, gAssistant2, user]);
      
      try {
        const result = extractJsonObject<GradingResult>(text);
        setGradingResult(result);
        setExerciseStep("graded");
      } catch (parseError) {
        throw new Error("Failed to parse grading result. Please try again.");
      }
    } catch (e: any) {
      alert(e.message || String(e));
    } finally {
      setBusy(false);
    }
  }

  function startNewExercise() {
    setExerciseStep("start");
    setExercise(null);
    setUserAnswer("");
    setGradingResult(null);
  }

  return (
    <div style={{ height: "100dvh", width: "100%", display: "flex", flexDirection: "column", overflow: "hidden" }}>
      {/* Header */}
      <header style={{ 
        display: "flex", 
        justifyContent: "space-between", 
        alignItems: "center", 
        padding: "16px 24px",
        borderBottom: "1px solid #eee"
      }}>
        <div>
          <h1 style={{ margin: 0, fontSize: "28px", fontWeight: "bold" }}>Carrera</h1>
          <p style={{ margin: "4px 0 0 0", fontSize: "14px", color: "#666" }}>powered by Gonka</p>
        </div>
        
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          {/* Current settings display */}
          <div style={{ fontSize: "12px", color: "#999", textAlign: "right" }}>
            <div>{s.baseUrl || "No base URL"}</div>
            <div>{s.model || "No model"}</div>
          </div>
          
          <button 
            onClick={() => setShowSettings(true)}
            style={{
              padding: "8px 16px",
              border: "1px solid #ddd",
              borderRadius: "6px",
              background: "white",
              cursor: "pointer",
              fontSize: "14px"
            }}
          >
            ⚙️ Settings
          </button>
        </div>
      </header>

      {/* Settings Modal */}
      {showSettings && (
        <div 
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "rgba(0,0,0,0.5)",
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            zIndex: 1000
          }}
          onClick={() => setShowSettings(false)}
        >
          <div 
            style={{
              backgroundColor: "white",
              borderRadius: "12px",
              padding: "24px",
              maxWidth: "500px",
              width: "90%",
              maxHeight: "80vh",
              overflow: "auto"
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h2 style={{ margin: 0 }}>Settings</h2>
              <button 
                onClick={() => setShowSettings(false)}
                style={{
                  background: "none",
                  border: "none",
                  fontSize: "24px",
                  cursor: "pointer",
                  padding: "0 4px"
                }}
              >
                ×
              </button>
            </div>
            
            <div style={{ display: "grid", gap: 12 }}>
          <label>
                <div style={{ marginBottom: 4, fontWeight: "500" }}>Base URL</div>
            <input
              placeholder="mock:  |  https://api.openai.com/v1  |  https://your-proxy.run.app/v1"
              value={s.baseUrl}
              onChange={(e) => setS({ ...s, baseUrl: e.target.value })}
                  style={{ 
                    width: "100%", 
                    padding: "8px 12px", 
                    border: "1px solid #ddd", 
                    borderRadius: "4px",
                    fontSize: "14px",
                    boxSizing: "border-box"
                  }}
            />
          </label>
              
          <label>
                <div style={{ marginBottom: 4, fontWeight: "500" }}>API key (optional)</div>
            <input
              placeholder="sk-... (only when calling a provider directly)"
              type="password"
              value={s.apiKey || ""}
              onChange={(e) => setS({ ...s, apiKey: e.target.value })}
                  style={{ 
                    width: "100%", 
                    padding: "8px 12px", 
                    border: "1px solid #ddd", 
                    borderRadius: "4px",
                    fontSize: "14px",
                    boxSizing: "border-box"
                  }}
            />
          </label>
              
          <label>
                <div style={{ marginBottom: 4, fontWeight: "500" }}>Model</div>
            <input
              placeholder="model-id (e.g., gpt-4o-mini or gonka-*)"
              value={s.model}
              onChange={(e) => setS({ ...s, model: e.target.value })}
                  style={{ 
                    width: "100%", 
                    padding: "8px 12px", 
                    border: "1px solid #ddd", 
                    borderRadius: "4px",
                    fontSize: "14px",
                    boxSizing: "border-box"
                  }}
            />
          </label>
        </div>
            
            <div style={{ marginTop: 16, display: "flex", gap: 8, alignItems: "center" }}>
              <button 
                disabled={!canCall || busy} 
                onClick={handlePing} 
                style={{
                  padding: "8px 16px",
                  border: "1px solid #ddd",
                  borderRadius: "6px",
                  background: canCall && !busy ? "#f8f9fa" : "#f5f5f5",
                  cursor: canCall && !busy ? "pointer" : "not-allowed",
                  fontSize: "14px"
                }}
              >
                {busy ? "Testing..." : "Test connection"}
            </button>

              <button 
                onClick={() => setS(getDefaultSettings())}
                title="Reset Base URL and Model to defaults"
                style={{
                  padding: "8px 12px",
                  border: "1px solid #ddd",
                  borderRadius: "6px",
                  background: "white",
                  cursor: "pointer",
                  fontSize: "14px"
                }}
              >
                Reset to default
              </button>
              
              {ping && (
                <span style={{ 
                  padding: "4px 8px", 
                  backgroundColor: "#e8f5e8", 
                  borderRadius: "4px", 
                  fontSize: "12px",
                  fontFamily: "monospace"
                }}>
                  {ping}
                </span>
              )}
            </div>
            
            {!canCall && (
              <p style={{ color: "#d32f2f", marginTop: 12, fontSize: "14px" }}>
                ⚠️ Enter Base URL and Model to continue
              </p>
            )}
            
            <p style={{ color: "#666", marginTop: 12, fontSize: "12px" }}>
              💡 Tip: Start with <code>mock:</code> (no network), then switch to a real Base URL.
            </p>
          </div>
        </div>
      )}

      {/* Main Content - Spanish Learning Exercise */}
      <main style={{ 
        flex: 1, 
        display: "flex", 
        justifyContent: "center", 
        alignItems: "center",
        padding: "32px 24px",
        width: "100%",
        overflow: "auto"
      }}>
        <div style={{ 
          width: "min(900px, 92vw)",
          textAlign: "center",
          margin: "0 auto"
        }}>
          
          {!canCall && (
            <div style={{
              padding: "32px",
              backgroundColor: "#fff3cd",
              border: "2px solid #ffeaa7",
              borderRadius: "20px",
              marginBottom: "24px",
              width: "100%",
              boxSizing: "border-box"
            }}>
              <h3 style={{ margin: "0 0 12px 0", color: "#856404", fontSize: "24px" }}>⚙️ Setup Required</h3>
              <p style={{ margin: 0, color: "#856404", fontSize: "16px" }}>
                Click Settings to configure your Base URL and Model before starting exercises.
              </p>
            </div>
          )}
        
          {exerciseStep === "start" && canCall && (
            <div style={{ 
              padding: "64px 48px",
              backgroundColor: "#f8f9fa",
              borderRadius: "20px",
              border: "2px dashed #dee2e6",
              width: "100%",
              boxSizing: "border-box"
            }}>
              <h2 style={{ margin: "0 0 20px 0", fontSize: "32px", color: "#333" }}>
                🇪🇸 Ready to Practice Spanish?
              </h2>
              <p style={{ margin: "0 0 32px 0", fontSize: "18px", color: "#666" }}>
                Get AI-generated exercises to improve your grammar and vocabulary
              </p>
              <button 
                disabled={!canCall || busy} 
                onClick={generateExercise}
                style={{ 
                  padding: "18px 40px", 
                  fontSize: "20px", 
                  backgroundColor: "#4CAF50", 
                  color: "white", 
                  border: "none", 
                  borderRadius: "16px",
                  cursor: canCall && !busy ? "pointer" : "not-allowed",
                  fontWeight: "500",
                  boxShadow: "0 4px 16px rgba(76, 175, 80, 0.3)"
                }}
              >
                {busy ? "Generating..." : "Start New Exercise"}
              </button>
            </div>
          )}

          {exerciseStep === "fill" && exercise && (
            <div style={{ 
              backgroundColor: "white",
              borderRadius: "20px",
              padding: "48px",
              boxShadow: "0 8px 32px rgba(0,0,0,0.12)",
              border: "1px solid #e9ecef",
              width: "100%",
              boxSizing: "border-box"
            }}>
              {/* Exercise Header */}
              <div style={{ marginBottom: 24 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <span style={{ 
                    padding: "4px 12px", 
                    backgroundColor: "#e3f2fd", 
                    color: "#1976d2", 
                    borderRadius: "20px", 
                    fontSize: "12px",
                    fontWeight: "500"
                  }}>
                    {exercise.difficulty}
                  </span>
                </div>
                <p style={{ margin: "8px 0", fontSize: "14px", color: "#666", textAlign: "left" }}>
                  {exercise.instructions}
                </p>
              </div>

              {/* Exercise Text */}
              <div style={{ 
                padding: "32px", 
                backgroundColor: "#f8f9fa", 
                borderRadius: "16px",
                border: "2px solid #e9ecef",
                marginBottom: 32
              }}>
                <p style={{ 
                  margin: 0, 
                  fontSize: "26px", 
                  fontFamily: "Georgia, serif",
                  lineHeight: 1.6,
                  color: "#333"
                }}>
                  {exercise.text}
                </p>
              </div>
              
              {/* Answer Input */}
              <div style={{ marginBottom: 32 }}>
                <label style={{ 
                  display: "block", 
                  marginBottom: 16, 
                  fontSize: "18px",
                  fontWeight: "500",
                  color: "#333",
                  textAlign: "left"
                }}>
                  Your answer:
                </label>
                <input 
                  value={userAnswer} 
                  onChange={(e) => setUserAnswer(e.target.value)}
                  placeholder="Type your answer here..."
                  style={{ 
                    width: "100%", 
                    padding: "20px 24px", 
                    fontSize: "20px",
                    border: "2px solid #dee2e6",
                    borderRadius: "16px",
                    outline: "none",
                    transition: "border-color 0.2s",
                    boxSizing: "border-box"
                  }}
                  onKeyPress={(e) => e.key === 'Enter' && gradeExercise()}
                  onFocus={(e) => e.target.style.borderColor = "#4CAF50"}
                  onBlur={(e) => e.target.style.borderColor = "#dee2e6"}
                />
              </div>
              
              {/* Action Buttons */}
              <div style={{ 
                display: "flex", 
                gap: 12, 
                justifyContent: "center",
                flexWrap: "wrap"
              }}>
                <button 
                  disabled={!canCall || busy || !userAnswer.trim()} 
                  onClick={gradeExercise}
                  style={{ 
                    padding: "16px 32px", 
                    fontSize: "18px", 
                    backgroundColor: canCall && !busy && userAnswer.trim() ? "#4CAF50" : "#ccc", 
                    color: "white", 
                    border: "none", 
                    borderRadius: "16px",
                    cursor: canCall && !busy && userAnswer.trim() ? "pointer" : "not-allowed",
                    fontWeight: "500",
                    boxShadow: canCall && !busy && userAnswer.trim() ? "0 4px 16px rgba(76, 175, 80, 0.3)" : "none",
                    minWidth: "160px"
                  }}
                >
                  {busy ? "Grading..." : "Check Answer"}
                </button>
                
                <button 
                  onClick={startNewExercise}
                  style={{ 
                    padding: "16px 32px", 
                    fontSize: "18px", 
                    backgroundColor: "transparent", 
                    color: "#666", 
                    border: "2px solid #dee2e6", 
                    borderRadius: "16px",
                    cursor: "pointer",
                    fontWeight: "500",
                    minWidth: "120px"
                  }}
                >
                  Skip
        </button>
              </div>
            </div>
          )}

          {exerciseStep === "graded" && exercise && gradingResult && (
            <div style={{ 
              backgroundColor: "white",
              borderRadius: "20px",
              padding: "48px",
              boxShadow: "0 8px 32px rgba(0,0,0,0.15)",
              border: `3px solid ${gradingResult.status === "pass" ? "#4CAF50" : "#f44336"}`,
              width: "100%",
              boxSizing: "border-box"
            }}>
              {/* Result Header */}
              <div style={{ 
                textAlign: "center",
                marginBottom: 32,
                padding: "24px",
                backgroundColor: gradingResult.status === "pass" ? "#e8f5e8" : "#ffeaea",
                borderRadius: "16px"
              }}>
                <h3 style={{ 
                  margin: "0 0 12px 0", 
                  fontSize: "32px",
                  color: gradingResult.status === "pass" ? "#2e7d32" : "#c62828"
                }}>
                  {gradingResult.status === "pass" ? "🎉 Excellent!" : "📚 Let's Learn"}
                </h3>
                <p style={{ 
                  margin: 0, 
                  fontSize: "18px", 
                  color: gradingResult.status === "pass" ? "#2e7d32" : "#c62828"
                }}>
                  {gradingResult.status === "pass" ? "You got it right!" : "Not quite, but that's how we learn!"}
                </p>
              </div>
              
              {/* Exercise Review */}
              <div style={{ 
                padding: "24px", 
                backgroundColor: "#f8f9fa", 
                borderRadius: "16px",
                marginBottom: 24,
                textAlign: "left"
              }}>
                <div style={{ marginBottom: 16 }}>
                  <strong style={{ color: "#666", fontSize: "16px" }}>Exercise:</strong>
                  <p style={{ margin: "8px 0", fontSize: "18px", fontFamily: "Georgia, serif" }}>
                    {exercise.text}
                  </p>
                </div>
                
                <div style={{ 
                  display: "grid", 
                  gridTemplateColumns: "1fr 1fr", 
                  gap: 20, 
                  marginTop: 20 
                }}>
                  <div>
                    <strong style={{ color: "#666", fontSize: "14px" }}>Your answer:</strong>
                    <p style={{ 
                      margin: "8px 0", 
                      fontSize: "16px", 
                      padding: "12px 16px",
                      backgroundColor: gradingResult.status === "pass" ? "#e8f5e8" : "#ffeaea",
                      borderRadius: "8px",
                      border: `1px solid ${gradingResult.status === "pass" ? "#4CAF50" : "#f44336"}`,
                      wordBreak: "break-word"
                    }}>
                      {userAnswer}
                    </p>
                  </div>
                  
                  <div>
                    <strong style={{ color: "#666", fontSize: "14px" }}>Correct answer:</strong>
                    <p style={{ 
                      margin: "8px 0", 
                      fontSize: "16px", 
                      padding: "12px 16px",
                      backgroundColor: "#e8f5e8",
                      borderRadius: "8px",
                      border: "1px solid #4CAF50",
                      wordBreak: "break-word"
                    }}>
                      {exercise.answer}
                    </p>
                  </div>
                </div>
              </div>
              
              {/* Explanation */}
              {gradingResult.explanation && (
                <div style={{ 
                  padding: "16px", 
                  backgroundColor: "#fff3cd", 
                  borderRadius: "12px",
                  border: "1px solid #ffeaa7",
                  marginBottom: 24,
                  textAlign: "left"
                }}>
                  <p style={{ margin: 0, fontSize: "14px", color: "#856404" }}>
                    <strong>💡 Learning tip:</strong> {gradingResult.explanation}
                  </p>
                </div>
              )}
              
              {/* Next Button */}
              <div style={{ textAlign: "center" }}>
                <button 
                  disabled={!canCall || busy} 
                  onClick={generateExercise}
                  style={{ 
                    padding: "18px 40px", 
                    fontSize: "20px", 
                    backgroundColor: "#4CAF50", 
                    color: "white", 
                    border: "none", 
                    borderRadius: "16px",
                    cursor: canCall && !busy ? "pointer" : "not-allowed",
                    fontWeight: "500",
                    boxShadow: "0 4px 16px rgba(76, 175, 80, 0.3)"
                  }}
                >
                  {busy ? "Generating..." : "Next Exercise"}
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      
    </div>
  );
}
