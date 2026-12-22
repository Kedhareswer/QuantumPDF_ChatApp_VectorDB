/** A two-page PDF about the app itself, so the first question can be asked without a file of your own. */
export const SAMPLE_NAME = "How QuantumPDF answers.pdf"

export async function loadSample(): Promise<File> {
  const response = await fetch("/sample.pdf")
  if (!response.ok) throw new Error("The sample could not be loaded.")
  return new File([await response.blob()], SAMPLE_NAME, { type: "application/pdf" })
}

export const SAMPLE_QUESTIONS = [
  "What happens to a claim the documents do not support?",
  "Where are my documents stored?",
  "How many AI calls does one question use?",
  "Compare the Fast and Thorough answer styles.",
]

export const QUESTIONS = [
  "Summarise this in five sentences.",
  "What are the main findings, and where are they?",
  "What dates, amounts and names are mentioned?",
  "What is left open or uncertain?",
]
