const SITE = "https://quantum-pdf.vercel.app"
const AUTHOR = { "@type": "Person", name: "Kedhareswer", url: "https://github.com/Kedhareswer" }

/** Facts only: search engines show this as given, so no ratings, reviews or counts nobody can check. */
const APPLICATION = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "QuantumPDF",
  description:
    "Ask questions about your own documents and see the page each answer came from. Reads PDF, Word, slides, spreadsheets, EPUB and pictures. Works with your own AI provider key.",
  url: SITE,
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web browser",
  browserRequirements: "Requires JavaScript",
  author: AUTHOR,
  creator: AUTHOR,
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  featureList: [
    "Answers that cite the page they came from",
    "Fact check of each answer against your documents",
    "Text recognition for scanned pages and pictures",
    "Choice of AI provider, with your own key",
    "Every step of the answering pipeline can be switched on or off",
  ],
  license: "https://opensource.org/licenses/MIT",
}

const QUESTIONS: Array<[string, string]> = [
  [
    "What is QuantumPDF?",
    "A web app for asking questions about your own documents. It finds the matching passages, writes an answer from them and links each claim to its page.",
  ],
  [
    "Which AI models can I use?",
    "Models from OpenAI, Anthropic, Google, Groq, Mistral, DeepSeek, xAI, OpenRouter and others, with your own API key.",
  ],
  [
    "Where do my documents go?",
    "They are kept in your browser. PDF pages are sent to the app's server to extract the text, and the passages that match a question are sent to the AI provider you chose.",
  ],
  ["Is it free?", "The app is free. Your AI provider may charge you for the requests made with your key."],
]

const FAQ = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: QUESTIONS.map(([name, text]) => ({ "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text } })),
}

export function StructuredData() {
  return [APPLICATION, FAQ].map((data) => (
    <script key={data["@type"]} type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />
  ))
}
