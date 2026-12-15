"use client";

import { useId, type CSSProperties } from "react";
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
        <code
          id={addressId}
          className="mcp-address-text"
          style={addressChars(address)}
          translate="no"
        >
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

/** How many characters the address has, so the type fits its own box. */
function addressChars(address: string) {
  return { "--address-chars": address.length } as CSSProperties;
}

/**
 * An address in running content (a list of doors): the same one unbroken,
 * box-fitted line as McpAddress, without the Copy button, up to text-xs.
 */
export function AddressLine({
  address,
  className,
}: {
  address: string;
  className?: string;
}) {
  return (
    <span className={cn("mcp-address-line", className)} data-address-line="">
      <code
        className="mcp-address-text mcp-address-text--small"
        style={addressChars(address)}
        translate="no"
      >
        {address}
      </code>
    </span>
  );
}

/** A whole address in a snippet: a URL, or a line that is only a path. */
const snippetAddress = /(https:\/\/\S+|^\/\S+$)/;

/**
 * Snippet text, one block per line. Each address gets a box-fitted line of
 * its own (AddressLine), so it never splits at a slash on a 320px phone; the
 * words around it wrap as ordinary text. Copy still takes the plain text.
 */
export function SnippetLines({ text }: { text: string }) {
  return text.split("\n").flatMap((line, lineIndex) => {
    if (line === "") {
      return [<span key={lineIndex} className="block min-h-5" />];
    }
    const parts = line.split(snippetAddress).filter((part) => part !== "");
    return parts.map((part, partIndex) =>
      snippetAddress.test(part) ? (
        <AddressLine
          key={`${lineIndex}-${partIndex}`}
          address={part}
          className="mcp-address-line--quiet"
        />
      ) : (
        <span key={`${lineIndex}-${partIndex}`} className="block">
          {part.trimEnd()}
        </span>
      ),
    );
  });
}
