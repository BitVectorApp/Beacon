import { createInterface } from "node:readline/promises"
import { stdin, stderr, stdout } from "node:process"
import {
  completeAuthorizationCallback,
  createAuthorizationTransaction,
  performInteractiveLogin,
  type AuthorizationTransaction,
} from "./auth.js"

export interface ManualAuthOptions {
  createTransaction?: () => AuthorizationTransaction
  completeCallback?: (callbackUrl: string, transaction: AuthorizationTransaction) => Promise<unknown>
  readCallbackUrl?: () => Promise<string>
  write?: (message: string) => void
}

export async function runBrowserAuth(
  options: { performLogin?: () => Promise<unknown>, write?: (message: string) => void } = {},
): Promise<void> {
  const performLogin = options.performLogin ?? performInteractiveLogin
  const write = options.write ?? writeToStdout

  await performLogin()
  write("Authentication completed successfully.")
}

export async function runManualAuth(options: ManualAuthOptions = {}): Promise<void> {
  const createTransaction = options.createTransaction ?? createAuthorizationTransaction
  const completeCallback = options.completeCallback ?? completeAuthorizationCallback
  const readCallbackUrl = options.readCallbackUrl ?? readCallbackUrlFromStdin
  const write = options.write ?? writeToStdout
  const transaction = createTransaction()

  write("Open this Navigator authorization URL in a browser:")
  write(transaction.authorizationUrl)
  write("After login, copy the complete callback URL from your browser's address bar and paste it below.")

  const callbackUrl = (await readCallbackUrl()).trim()
  if (!callbackUrl) {
    throw new Error("No authorization callback URL was provided")
  }

  await completeCallback(callbackUrl, transaction)
  write("Authentication completed successfully.")
}

async function readCallbackUrlFromStdin(): Promise<string> {
  const readline = createInterface({ input: stdin, output: stderr })
  try {
    return await readline.question("Callback URL: ")
  } finally {
    readline.close()
  }
}

function writeToStdout(message: string): void {
  stdout.write(`${message}\n`)
}
