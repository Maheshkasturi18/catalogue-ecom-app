import { config } from '../config/index.js'

let sink = (m) => {
  if (config.nodeEnv === 'test') return
  console.log(`[email] to=${m.to} subject="${m.subject}"\n${m.body}\n`)
}

// Replaces where emails go; tests use it to capture messages.
export const setEmailSink = (fn) => {
  sink = fn
}

// "Sends" an email by printing it to the console, since real email is out of scope.
export const sendEmail = (message) => sink(message)
