"use client"

import * as SwitchPrimitives from "@radix-ui/react-switch"
import * as React from "react"

import { cn } from "@/lib/utils"

const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitives.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitives.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitives.Root
    ref={ref}
    className={cn(
      "inline-flex h-6 w-11 shrink-0 items-center border-2 border-black bg-white transition-colors duration-150 ease-out data-[state=checked]:bg-black focus-visible:outline-black disabled:cursor-not-allowed disabled:opacity-40",
      className
    )}
    {...props}
  >
    <SwitchPrimitives.Thumb className="motion-move pointer-events-none block h-4 w-4 translate-x-0.5 bg-black transition-[transform,background-color] duration-150 ease-out data-[state=checked]:translate-x-[22px] data-[state=checked]:bg-white" />
  </SwitchPrimitives.Root>
))
Switch.displayName = SwitchPrimitives.Root.displayName

export { Switch }
