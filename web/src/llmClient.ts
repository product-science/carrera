export type ChatMsg = { role: "system" | "user" | "assistant"; content: string };

export type ClientSettings = {
  baseUrl: string;   // e.g., https://YOUR-ENDPOINT/v1  |  "mock:" for stub
  apiKey?: string;   // optional: include when calling a provider directly
  model: string;     // e.g., gpt-4o-mini or your Gonka model id
};

function isMock(baseUrl: string) {
  return baseUrl.trim().toLowerCase().startsWith("mock");
}

async function mockOnce(messages: ChatMsg[]): Promise<{ text: string; raw: any }> {
  const last = messages[messages.length - 1]?.content || "";
  
  if (/pong/i.test(last)) return { text: "pong", raw: { mock: true } };
  
  // Mock exercise generation
  if (/generate.*spanish.*exercise/i.test(last)) {
    const exercises = [
      {
        type: "cloze",
        text: "Ayer ____ (ir) al mercado con mi hermana.",
        answer: "fui",
        instructions: "Fill in the blank with the correct preterite form of the verb 'ir'",
        difficulty: "intermediate"
      },
      {
        type: "cloze", 
        text: "Mi hermana ____ muy inteligente.",
        answer: "es",
        instructions: "Choose between 'ser' and 'estar' - fill in the correct form",
        difficulty: "beginner"
      },
      {
        type: "cloze",
        text: "Si tuviera dinero, ____ (comprar) una casa nueva.",
        answer: "compraría",
        instructions: "Complete with the correct conditional form of 'comprar'",
        difficulty: "advanced"
      },
      {
        type: "cloze",
        text: "Necesito hablar ____ mi profesor sobre la tarea.",
        answer: "con",
        instructions: "Fill in the blank with the correct preposition",
        difficulty: "beginner"
      }
    ];
    
    const randomExercise = exercises[Math.floor(Math.random() * exercises.length)];
    return { text: JSON.stringify(randomExercise), raw: { mock: true } };
  }
  
  // Mock exercise grading
  if (/grade.*answer/i.test(last)) {
    // Extract student answer for basic mock logic
    const studentMatch = last.match(/Student answer: "([^"]+)"/);
    const correctMatch = last.match(/Correct answer: "([^"]+)"/);
    
    if (studentMatch && correctMatch) {
      const studentAnswer = studentMatch[1].toLowerCase().trim();
      const correctAnswer = correctMatch[1].toLowerCase().trim();
      
      // Simple mock grading logic
      const isCorrect = studentAnswer === correctAnswer || 
                       (correctAnswer === "es" && studentAnswer === "está") || // common confusion
                       (correctAnswer === "fui" && (studentAnswer === "fue" || studentAnswer === "iba"));
      
      if (isCorrect) {
        return { 
          text: JSON.stringify({ status: "pass", explanation: "" }), 
          raw: { mock: true } 
        };
      } else {
        const explanations = [
          "Remember that 'ser' is used for permanent characteristics, while 'estar' is for temporary states.",
          "The preterite tense 'fui' is used for completed actions in the past. 'Fue' is for third person.",
          "Check the verb conjugation - this form doesn't match the subject pronoun.",
          "This preposition doesn't work with this verb. Try thinking about the relationship being expressed."
        ];
        
        const randomExplanation = explanations[Math.floor(Math.random() * explanations.length)];
        return { 
          text: JSON.stringify({ 
            status: "fail", 
            explanation: `${randomExplanation} The correct answer is "${correctAnswer}".`
          }), 
          raw: { mock: true } 
        };
      }
    }
    
    // Default fail response
    return { 
      text: JSON.stringify({ 
        status: "fail", 
        explanation: "Please check your answer and try again." 
      }), 
      raw: { mock: true } 
    };
  }
  
  // Fallback for old functionality
  return {
    text: [
      "• You mixed up the verb form.",
      "• Watch the preposition after that adjective.", 
      "• Word order sounds unnatural here.",
      "\nMicro‑drill: Write 3 variants swapping the preposition and correct verb form."
    ].join("\n"),
    raw: { mock: true }
  };
}

export async function chatOnce(
  s: ClientSettings,
  messages: ChatMsg[],
  temperature = 0.2,
  signal?: AbortSignal
): Promise<{ text: string; raw: any }> {
  if (!s.baseUrl || !s.model) throw new Error("Missing Base URL or model.");

  if (isMock(s.baseUrl)) {
    return mockOnce(messages);
  }

  const url = `${s.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (s.apiKey) headers.Authorization = `Bearer ${s.apiKey}`; // optional

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ model: s.model, messages, temperature }),
    signal,
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`LLM error ${res.status}: ${body}`);
  }
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content ?? "";
  return { text, raw: data };
}
