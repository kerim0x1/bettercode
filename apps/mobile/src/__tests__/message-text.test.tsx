import { describe, expect, it } from "@jest/globals"
import { render, screen } from "@testing-library/react-native"
import { MarkdownText } from "@/components/markdown-text"

describe("a message's text", () => {
  it("shows a code block inside a numbered step as code", async () => {
    await render(
      <MarkdownText
        content={[
          "1. Install it:",
          "   ```sh",
          "   # as an admin",
          "   npm install \\",
          "     --global tool",
          "   ```",
          "2. Run it.",
        ].join("\n")}
      />
    )
    expect(screen.getByText("sh")).toBeTruthy()
    expect(
      screen.getByText("# as an admin\nnpm install \\\n  --global tool")
    ).toBeTruthy()
    expect(screen.queryByText(/```/)).toBeNull()
  })

  it("keeps an empty line of a quote in the quote", async () => {
    await render(<MarkdownText content={"> First\n>\n> Second"} />)
    expect(screen.getByText("First")).toBeTruthy()
    expect(screen.getByText("Second")).toBeTruthy()
    expect(screen.queryByText(">")).toBeNull()
  })
})
