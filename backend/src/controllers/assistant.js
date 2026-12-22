import { chat as askAssistant } from '../ai/rag/assistant.js'

// Answers a shopping question from the catalogue.
export async function chat(req, res) {
  res.json(await askAssistant(req.valid.body))
}
