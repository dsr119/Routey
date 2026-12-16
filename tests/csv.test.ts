import { describe, expect, it } from "vitest";
import { csvCell, dollars, toCsv } from "@/lib/csv";

describe("csv", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(csvCell('Smith, "Bob"')).toBe('"Smith, ""Bob"""');
    expect(csvCell("a\nb")).toBe('"a\nb"');
  });
  it("defuses formulas but keeps negative numbers", () => {
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("-12.50")).toBe("-12.50");
    expect(csvCell("@cmd")).toBe("'@cmd");
  });
  it("builds rows", () => {
    expect(toCsv(["a", "b"], [[1, null]])).toBe("a,b\r\n1,\r\n");
    expect(dollars(12345)).toBe("123.45");
  });
});
