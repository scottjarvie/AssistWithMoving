"use client";

import { useId } from "react";
import { cn } from "@/lib/utils";
import { CopyTextButton } from "./copy-text-button";
import "./mcp-address.css";

/**
 * The connection address on one unbroken line. The address is sized from its
 * own box (a container query), so it fits from a 320px phone up without
 * wrapping or clipping; Copy keeps its visible words ("Copy", then "Copied")
 * as its name and moves beneath the address when the box is narrow.
 */
export function McpAddress({
  address,
  className,
}: {
  address: string;
  className?: string;
}) {
  const id = useId();
  const addressId = `${id}-address`;
  return (
    <div className={cn("mcp-address", className)} data-mcp-address="">
      <div className="mcp-address-field">
        <code id={addressId} className="mcp-address-text" translate="no">
          {address}
        </code>
      </div>
      <CopyTextButton
        text={address}
        label="Copy"
        describedBy={addressId}
        className="mcp-address-copy min-h-11"
      />
    </div>
  );
}
