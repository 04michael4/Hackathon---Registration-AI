import { afterEach, describe, expect, it, vi } from "vitest";
import { proxyBackend } from "./api/backendProxy";
import { suggestCourses } from "./api/catalogClient";
import { highlight, normalizeQuery } from "./courseSuggest";

afterEach(() => vi.unstubAllGlobals());
const marked = (text: string, q: string) => highlight(text, q).map(p => p.match ? `[${p.text}]` : p.text).join("");

describe("course suggestions", () => {
  it("marks the typed part of a code however it is spelled", () => {
    for (const q of ["cse17", "CSE 017", "cse-17"]) expect(marked("CSE 017", q)).toBe("[CSE 017]");
    expect(marked("CSE 109", "cse10")).toBe("[CSE 10]9"); expect(marked("CSE 109", "cs")).toBe("[CS]E 109"); expect(marked("CSE 017", "17")).toBe("CSE [017]");
  });
  it("marks title words, at word starts when there are any", () => {
    expect(marked("Programming and Data Structures", "data str")).toBe("Programming and [Data] [Str]uctures");
    expect(marked("Calculus and Analysis", "a")).toBe("Calculus [a]nd [A]nalysis");
    expect(marked("Programming", "gram")).toBe("Pro[gram]ming"); expect(marked("C++ (Advanced)", "c++ (")).toBe("[C++] [(]Advanced)");
    expect(marked("Calculus", "xyz")).toBe("Calculus");
  });
  it("treats different spacing and case as one search", () => expect(normalizeQuery("  CSE   109 ")).toBe("cse 109"));
  it("asks the suggest endpoint with the term and subject, and refuses a malformed answer", async () => {
    const items = [{ courseId: "CSE-109", title: "Systems Software", credits: 4 }];
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ items })).mockResolvedValueOnce(Response.json({ items: [{ courseId: 1 }] }));
    vi.stubGlobal("fetch", fetcher);
    expect(await suggestCourses("cse 1", "2027-SPRING", "CSE")).toEqual(items);
    expect(fetcher.mock.calls[0][0]).toBe("/api/backend/courses/suggest?term=2027-SPRING&q=cse+1&subject=CSE");
    await expect(suggestCourses("cse", "2027-SPRING")).rejects.toThrow("Invalid catalog response");
  });
  it("is allowed through the proxy for reading only", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ items: [] })); vi.stubGlobal("fetch", fetcher);
    const url = "http://localhost/api/backend/courses/suggest?term=2027-SPRING&q=cse";
    expect((await proxyBackend(new Request(url), ["courses", "suggest"], "http://localhost:8080")).status).toBe(200);
    expect(String(fetcher.mock.calls[0][0])).toBe("http://localhost:8080/api/courses/suggest?term=2027-SPRING&q=cse");
    expect((await proxyBackend(new Request(url, { method: "POST" }), ["courses", "suggest"], "http://localhost:8080")).status).toBe(404);
  });
});
