"use client"

import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useMediaQuery } from "@/hooks/use-media-query"
import { useAppStore } from "@/lib/store"
import { FileText, PanelLeftClose, PanelLeftOpen, Settings, X } from "lucide-react"
import { useEffect, useRef, type ReactNode } from "react"

export const PHONE = "(max-width: 1023px)"

export type Panel = "documents" | "settings"

/** Older saved settings can name tabs that no longer exist. */
const panelOf = (tab: string): Panel => (tab === "settings" ? "settings" : "documents")

/**
 * Documents and Setup: a column on large screens, a drawer on phones. It is one element in both,
 * so a running upload or a typed key survives closing it.
 */
export function Sidebar({ documents, setup, count }: { documents: ReactNode; setup: ReactNode; count: number }) {
  const { activeTab, setActiveTab, sidebarOpen, setSidebarOpen, sidebarCollapsed, setSidebarCollapsed } = useAppStore()
  const isPhone = useMediaQuery(PHONE)
  const closeButton = useRef<HTMLButtonElement>(null)
  const drawerOpen = isPhone && sidebarOpen
  const collapsed = sidebarCollapsed && !isPhone
  const panel = panelOf(activeTab)

  useEffect(() => {
    if (!drawerOpen) return
    // A step that opens the drawer may already have moved focus to its field.
    const frame = requestAnimationFrame(() => {
      if (!document.getElementById("sidebar")?.contains(document.activeElement)) closeButton.current?.focus()
    })
    const onKey = (event: KeyboardEvent) => {
      // Dialogs and menus opened from the drawer close first.
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("[role=menu], [role=listbox], [role=alertdialog]")) setSidebarOpen(false)
    }
    document.addEventListener("keydown", onKey)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener("keydown", onKey)
    }
  }, [drawerOpen, setSidebarOpen])

  const expand = (tab: Panel) => {
    setActiveTab(tab)
    setSidebarCollapsed(false)
  }

  return (
    <>
      <div
        aria-hidden="true"
        onClick={() => setSidebarOpen(false)}
        className={`fixed inset-0 z-40 bg-black/60 transition-opacity duration-300 ease-out lg:hidden ${sidebarOpen ? "" : "pointer-events-none opacity-0"}`}
      />
      {/* Not <aside>: on phones it becomes a dialog, a role <aside> may not take. */}
      <div
        id="sidebar"
        aria-label="Documents and setup"
        inert={isPhone && !sidebarOpen}
        role={drawerOpen ? "dialog" : "complementary"}
        aria-modal={drawerOpen || undefined}
        className={`motion-move fixed inset-y-0 left-0 z-40 flex h-dvh w-[calc(100%-3rem)] max-w-[352px] shrink-0 flex-col border-r-2 border-black bg-white transition-transform duration-300 ease-drawer lg:static lg:max-w-none lg:translate-x-0 lg:transition-none ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        } ${collapsed ? "lg:w-16" : "lg:w-[352px]"}`}
      >
        <div className={`flex h-16 shrink-0 items-center bg-black text-white ${collapsed ? "justify-center" : "justify-between pl-4 pr-3"}`}>
          {!collapsed && <p className="text-lg font-bold tracking-tight">QUANTUM PDF</p>}
          <Button
            ref={closeButton}
            variant="ghost"
            size="icon"
            className="hover:bg-white hover:text-black lg:hidden"
            aria-label="Close panel"
            onClick={() => setSidebarOpen(false)}
          >
            <X />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="hidden hover:bg-white hover:text-black lg:inline-flex"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            onClick={() => setSidebarCollapsed(!collapsed)}
          >
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </Button>
        </div>

        {collapsed && (
          <nav aria-label="Panels" className="flex flex-col items-center gap-2 py-4">
            <Button variant="outline" size="icon" aria-label="Open documents" onClick={() => expand("documents")}><FileText /></Button>
            <Button variant="outline" size="icon" aria-label="Open setup" onClick={() => expand("settings")}><Settings /></Button>
          </nav>
        )}

        <Tabs value={panel} onValueChange={setActiveTab} className={collapsed ? "hidden" : "@container flex min-h-0 flex-1 flex-col"}>
          <div className="p-4">
            <TabsList aria-label="Panels">
              <TabsTrigger value="documents" data-tour="tab-documents" className="relative"><FileText aria-hidden="true" /> Documents{count > 0 && <span className="absolute right-2 font-mono text-xs tabular-nums">{count}</span>}</TabsTrigger>
              <TabsTrigger value="settings" data-tour="tab-settings"><Settings aria-hidden="true" /> Setup</TabsTrigger>
            </TabsList>
          </div>
          {/* Sized from the panel, not from what the scrollbar leaves: fields keep their width whether one shows or not. */}
          <TabsContent value="documents" className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-8 pl-4 pt-1"><div className="w-[calc(100cqw-2rem)]">{documents}</div></TabsContent>
          <TabsContent value="settings" className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-8 pl-4 pt-1"><div className="w-[calc(100cqw-2rem)]">{setup}</div></TabsContent>
        </Tabs>
      </div>
    </>
  )
}
