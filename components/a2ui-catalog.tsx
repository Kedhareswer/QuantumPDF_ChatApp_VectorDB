"use client"

import { AnswerText } from "@/components/answer-text"
import { A2UI_CATALOG_ID } from "@/lib/a2ui-answer"
import { linkCitations, type CitableChunk } from "@/lib/citation-format"
import { createComponentImplementation } from "@a2ui/react"
import { Catalog } from "@a2ui/web_core"
import {
  BASIC_FUNCTIONS,
  ButtonApi,
  CardApi,
  ChoicePickerApi,
  ColumnApi,
  DividerApi,
  ListApi,
  RowApi,
  TabsApi,
  TextApi,
  TextFieldApi,
} from "@a2ui/web_core/catalogs/basic/v1"
import { CommonSchemas } from "@a2ui/web_core/v1_0"
import { createContext, useContext, useId, useState } from "react"
import { z } from "zod"

/** What the components need from the answer they are drawn in. */
export interface SurfaceHost {
  passages: CitableChunk[]
  onCite: (index: number) => void
  /** No question can be sent just now (an answer is being written, or nothing is connected). */
  busy: boolean
}

export const SurfaceHostContext = createContext<SurfaceHost>({ passages: [], onCite: () => {}, busy: false })

/** Text from the model, with the same Markdown and citation chips as the written answer. */
function Cited({ text, small }: { text: string; small?: boolean }) {
  const { passages, onCite } = useContext(SurfaceHostContext)
  return (
    <div className={small ? "text-xs text-gray-600 [&_.markdown-content]:text-xs [&_.markdown-content]:leading-5" : "min-w-0"}>
      <AnswerText content={linkCitations(text, passages)} onCite={onCite} />
    </div>
  )
}

const Text = createComponentImplementation(TextApi, ({ props }) => <Cited text={props.text ?? ""} small={props.variant === "caption"} />)

const Column = createComponentImplementation(ColumnApi, ({ props, buildChild }) => (
  <div className="flex min-w-0 flex-col gap-4">{(props.children as string[]).map((child) => buildChild(child))}</div>
))

// Wraps, so a row of figures or buttons never runs off a phone.
const Row = createComponentImplementation(RowApi, ({ props, buildChild }) => (
  <div className="flex min-w-0 flex-wrap items-stretch gap-3">{(props.children as string[]).map((child) => buildChild(child))}</div>
))

const List = createComponentImplementation(ListApi, ({ props, buildChild }) => (
  <ul className={props.direction === "horizontal" ? "flex min-w-0 flex-wrap gap-3" : "min-w-0 divide-y divide-gray-300 border-y border-gray-300"}>
    {(props.children as string[]).map((child) => (
      <li key={child} className={props.direction === "horizontal" ? "min-w-0" : "min-w-0 py-3"}>
        {buildChild(child)}
      </li>
    ))}
  </ul>
))

const Card = createComponentImplementation(CardApi, ({ props, buildChild }) => (
  <div className="min-w-0 flex-1 basis-56 border-2 border-black p-4">{buildChild(props.child)}</div>
))

const Divider = createComponentImplementation(DividerApi, () => <hr className="border-t-2 border-gray-300" />)

const Tabs = createComponentImplementation(TabsApi, ({ props, buildChild }) => {
  const [active, setActive] = useState(0)
  const id = useId()
  const tabs: { title?: string; child: string }[] = props.tabs ?? []
  const shown = Math.min(active, tabs.length - 1)
  return (
    <div className="min-w-0">
      <div
        role="tablist"
        className="flex gap-6 overflow-x-auto overflow-y-hidden border-b-2 border-black"
        onKeyDown={(event) => {
          const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0
          if (!step) return
          const next = (shown + step + tabs.length) % tabs.length
          setActive(next)
          document.getElementById(`${id}-tab-${next}`)?.focus()
        }}
      >
        {tabs.map((tab: { title?: string }, index: number) => (
          <button
            key={index}
            type="button"
            role="tab"
            id={`${id}-tab-${index}`}
            aria-selected={index === shown}
            aria-controls={`${id}-panel`}
            tabIndex={index === shown ? 0 : -1}
            onClick={() => setActive(index)}
            className={`min-h-11 shrink-0 border-b-4 text-sm font-semibold transition-colors ${index === shown ? "border-black text-black" : "border-transparent text-gray-600 hover:text-black"}`}
          >
            {tab.title}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${shown}`} tabIndex={0} className="min-w-0 pt-4">
        {tabs[shown] && buildChild(tabs[shown].child)}
      </div>
    </div>
  )
})

const BUTTON = "inline-flex min-h-11 max-w-full items-center self-start px-4 py-2 text-left text-sm font-semibold transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100 [&_p]:mb-0"

const Button = createComponentImplementation(ButtonApi, ({ props, buildChild }) => {
  const { busy } = useContext(SurfaceHostContext)
  const look =
    props.variant === "primary"
      ? "border-2 border-black bg-black text-white hover:bg-gray-800 [&_.markdown-content]:text-white"
      : props.variant === "borderless"
        ? "px-0 underline underline-offset-4 hover:no-underline"
        : "border-2 border-black bg-white text-black hover:bg-gray-100"
  return (
    <button type="button" className={`${BUTTON} ${look}`} disabled={busy || props.isValid === false} onClick={() => props.action?.()}>
      <span className="pointer-events-none min-w-0 [&_.markdown-content]:text-sm [&_.markdown-content]:leading-5">{buildChild(props.child)}</span>
    </button>
  )
})

const ChoicePicker = createComponentImplementation(ChoicePickerApi, ({ props }) => {
  const name = useId()
  const many = props.variant === "multipleSelection"
  const chosen: string[] = Array.isArray(props.value) ? props.value : []
  const toggle = (value: string) =>
    props.setValue(many ? (chosen.includes(value) ? chosen.filter((item) => item !== value) : [...chosen, value]) : [value])
  return (
    <fieldset className="min-w-0">
      {props.label && <legend className="mb-2 text-sm font-semibold">{props.label}</legend>}
      <div className="flex flex-wrap gap-2">
        {(props.options ?? []).map((option: { label?: string; value: string }) => {
          const on = chosen.includes(option.value)
          return (
            <label
              key={option.value}
              className={`flex min-h-11 cursor-pointer items-center gap-2 border-2 border-black px-3 py-2 text-sm transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-black ${on ? "bg-black text-white" : "bg-white hover:bg-gray-100"}`}
            >
              <input type={many ? "checkbox" : "radio"} name={name} className="sr-only" checked={on} onChange={() => toggle(option.value)} />
              {option.label}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
})

const TextField = createComponentImplementation(TextFieldApi, ({ props }) => {
  const id = useId()
  const shared = {
    id,
    value: props.value ?? "",
    placeholder: props.placeholder ?? undefined,
    className: "w-full border-2 border-black bg-white px-3 py-2 text-sm",
  }
  return (
    <div className="min-w-0 flex-1 basis-56">
      <label htmlFor={id} className="mb-2 block text-sm font-semibold">{props.label}</label>
      {props.variant === "longText" ? (
        <textarea {...shared} rows={3} onChange={(event) => props.setValue(event.target.value)} />
      ) : (
        <input {...shared} type={props.variant === "number" ? "number" : "text"} onChange={(event) => props.setValue(event.target.value)} />
      )}
    </div>
  )
})

/** One key figure. The only component here that the basic A2UI catalog does not have. */
const StatApi = {
  name: "Stat",
  schema: z.object({
    label: CommonSchemas.DynamicString,
    value: CommonSchemas.DynamicString,
    note: CommonSchemas.DynamicString.optional(),
  }),
}

const Stat = createComponentImplementation(StatApi, ({ props }) => (
  <div className="min-w-0 flex-1 basis-[8.5rem] border-2 border-black p-4">
    <p className="text-xs text-gray-600">{props.label}</p>
    <p className="mt-1 text-2xl font-black leading-tight tracking-tight tabular-nums [overflow-wrap:anywhere]">{props.value}</p>
    {props.note && <div className="-ml-0.5 mt-2"><Cited text={props.note} small /></div>}
  </div>
))

/**
 * Everything an answer may draw: ten components of the A2UI basic catalog,
 * with its property names, drawn in this app's own style, plus Stat. Pictures,
 * video, sound and links are left out on purpose, so an answer cannot load
 * anything from another site.
 */
export const answerCatalog = new Catalog(
  A2UI_CATALOG_ID,
  "1.0",
  [Text, Column, Row, List, Card, Divider, Tabs, Button, ChoicePicker, TextField, Stat],
  BASIC_FUNCTIONS.filter((fn) => fn.name !== "openUrl"),
)
