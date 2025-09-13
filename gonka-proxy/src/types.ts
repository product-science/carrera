export type Role = "system" | "user" | "assistant";
export interface ChatMessage { role: Role; content: string }
export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  presence_penalty?: number;
  frequency_penalty?: number;
  stop?: string | string[];
  // stream allowed in body but ignored in this non-streaming v1
  stream?: boolean;
  // anything else should pass-through
  [key: string]: any;
}
