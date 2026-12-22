import { config } from '../config/index.js'

// Real email is out of scope, so "sending" an email writes it to the console.
// Tests swap the sink to capture messages instead.
let sink = (m) => {
  if (config.nodeEnv === 'test') return
  console.log(`[email] to=${m.to} subject="${m.subject}"\n${m.body}\n`)
}
export const setEmailSink = (fn) => {
  sink = fn
}
export const sendEmail = (message) => sink(message)
