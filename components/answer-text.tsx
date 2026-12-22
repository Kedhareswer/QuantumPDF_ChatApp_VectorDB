"use client"

import Mermaid from "@/components/mermaid"
import { CITE_HREF_PREFIX } from "@/lib/citation-format"
import rehypeKatex from "rehype-katex"
import ReactMarkdown, { type Components, type ExtraProps } from "react-markdown"
import remarkGfm from "remark-gfm"
import remarkMath from "remark-math"
import { memo, type ComponentPropsWithoutRef } from "react"

type MarkdownCodeProps = ComponentPropsWithoutRef<"code"> & ExtraProps

const CHIP = "inline-flex items-center justify-center align-super ml-0.5 min-w-[1.15rem] h-[1.15rem] px-1 border bg-white font-mono text-[11px] leading-none font-bold"

// The punctuation after a chip travels with it as "[1 .](#cite-1)", so it never starts a line alone.
const joinPunctuation = (content: string) => content.replace(/\[([^\]\s]+)\]\((#cite-\d+)\)([.,;:!?)]+)/g, "[$1 $3]($2)")

function Chip({ href, text, onCite }: { href: string; text: string; onCite: (index: number) => void }) {
  const [label, after] = text.split(" ")
  const index = Number(href.slice(CITE_HREF_PREFIX.length))
  return (
    <span className="whitespace-nowrap">
      {index === 0 ? (
        <span aria-hidden="true" className={`${CHIP} border-gray-400 text-gray-500`}>{label}</span>
      ) : (
        // Opens the passage it cites.
        <button
          type="button"
          onClick={() => onCite(index - 1)}
          // before: pseudo-element widens the tap area without making the chip look bigger
          className={`${CHIP} relative border-black text-black transition-colors hover:bg-black hover:text-white before:absolute before:-inset-2 before:content-['']`}
          aria-label={`Show source ${label}`}
          title={`Show source ${label}`}
        >
          {label}
        </button>
      )}
      {after}
    </span>
  )
}

/** An answer as Markdown, with citation chips that open the passage they cite. */
export const AnswerText = memo(
  function AnswerText({ content, onCite }: { content: string; onCite: (index: number) => void }) {
    return (
      <div className="markdown-content text-[15px] leading-7">
          <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkMath]}
            rehypePlugins={[rehypeKatex]}
            components={{
              h1: ({ children }) => <h1 className="text-xl md:text-2xl font-black tracking-tight mb-3 mt-6 first:mt-0 break-words">{children}</h1>,
              h2: ({ children }) => <h2 className="text-base md:text-lg font-bold tracking-tight mb-3 mt-7 first:mt-0 pb-1.5 border-b-2 border-black break-words">{children}</h2>,
              h3: ({ children }) => <h3 className="text-[0.95em] font-bold mb-2 mt-5 first:mt-0 break-words">{children}</h3>,
              h4: ({ children }) => <h4 className="font-bold mb-2 mt-4 first:mt-0 break-words">{children}</h4>,
              h5: ({ children }) => <h5 className="font-bold mb-2 mt-4 first:mt-0 break-words">{children}</h5>,
              h6: ({ children }) => <h6 className="font-bold mb-2 mt-4 first:mt-0 break-words">{children}</h6>,
              p: ({ children }) => <p className="mb-4 last:mb-0 break-words">{children}</p>,
              ul: ({ children }) => <ul className="list-disc marker:text-black pl-5 mb-4 last:mb-0 space-y-2">{children}</ul>,
              ol: ({ children }) => <ol className="list-decimal marker:font-mono marker:text-xs pl-5 mb-4 last:mb-0 space-y-2">{children}</ol>,
              li: ({ children }) => <li className="pl-1 break-words">{children}</li>,
              blockquote: ({ children }) => (
                <blockquote className="my-4 border-l-4 border-black pl-4 text-gray-700">
                  {children}
                </blockquote>
              ),
              code: (props: MarkdownCodeProps) => {
                const { children, ...rest } = props;
                // A fenced block always ends in a line break; inline code never has one.
                const inline = !props.className && !String(children).includes("\n")
                const className = props.className || ''
                const langMatch = /language-(\w+)/.exec(className)
                const language = langMatch ? langMatch[1] : undefined
                const codeString = String(children).trim()

                if (!inline && language === 'mermaid') {
                  return <Mermaid chart={codeString} />
                }

                return inline ? (
                  <code className="bg-gray-100 px-1 py-0.5 text-[0.875em] font-mono [overflow-wrap:anywhere]" {...rest}>
                    {children}
                  </code>
                ) : (
                  <code className="block text-[13px] leading-6 font-mono whitespace-pre-wrap break-words" {...rest}>
                    {children}
                  </code>
                );
              },
              pre: ({ children }) => (
                <pre className="mb-4 last:mb-0 border-2 border-gray-300 bg-gray-50 p-3">
                  {children}
                </pre>
              ),
              table: ({ children }) => (
                <div className="mb-4 overflow-x-auto last:mb-0" tabIndex={0} role="region" aria-label="Table">
                  <table className="min-w-full border-collapse text-sm leading-6">
                    {children}
                  </table>
                </div>
              ),
              thead: ({ children }) => (
                <thead className="">
                  {children}
                </thead>
              ),
              tbody: ({ children }) => <tbody>{children}</tbody>,
              tr: ({ children }) => <tr className="border-b border-gray-200">{children}</tr>,
              th: ({ children }) => (
                <th className="border-b-2 border-black py-2 pr-4 text-left align-bottom font-semibold">
                  {children}
                </th>
              ),
              td: ({ children }) => (
                <td className="py-2 pr-4 align-top tabular-nums">
                  {children}
                </td>
              ),
              strong: ({ children }) => <strong className="font-bold">{children}</strong>,
              em: ({ children }) => <em className="italic">{children}</em>,
              a: ({ href, children }) => href?.startsWith(CITE_HREF_PREFIX) ? (
                <Chip href={href} text={String(children)} onCite={onCite} />
              ) : (
                <a
                  href={href}
                  className="underline underline-offset-2 hover:no-underline [overflow-wrap:anywhere]"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {children}
                </a>
              ),
              hr: () => <hr className="my-6 border-t-2 border-gray-300" />,
              // An answer never loads a picture: the address could carry document text to another site.
              img: ({ src, alt }) => typeof src === "string" && /^https?:/i.test(src) ? (
                <a href={src} className="underline underline-offset-2 break-all" target="_blank" rel="noopener noreferrer">
                  {alt || "Picture"} (link)
                </a>
              ) : <>{alt}</>,
            } as Components}
        >
          {joinPunctuation(content)}
        </ReactMarkdown>
      </div>
    )
  },
  (before, after) => before.content === after.content,
)
