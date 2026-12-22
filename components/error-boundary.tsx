"use client"

import { Button } from "@/components/ui/button"
import { Component, type ErrorInfo, type ReactNode } from "react"

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("The page crashed:", error, info.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <main className="grid min-h-dvh place-items-center bg-white p-4 text-black">
        <div role="alert" className="w-full max-w-md space-y-4 border-2 border-black p-6 shadow-hard">
          <h1 className="text-lg font-bold">This page stopped working</h1>
          <p className="text-sm text-gray-600 [overflow-wrap:anywhere]">{error.message}</p>
          <p className="text-sm text-gray-600">Saved documents and chat are still in this browser.</p>
          <div className="flex gap-3">
            <Button onClick={() => window.location.reload()}>Reload the page</Button>
            <Button variant="outline" onClick={() => this.setState({ error: null })}>Try to continue</Button>
          </div>
        </div>
      </main>
    )
  }
}
