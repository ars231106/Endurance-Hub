import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// The CSP silently blocks all of these, so the page would load and do nothing.
test.each(["index.html", "public/learn.html", "public/learn.js"])("%s has nothing inline", (file) => {
  const text = readFileSync(file, "utf-8");
  expect(text).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>|<style|<[a-z][^>]*\s(on[a-z]+|style)=["']/);
});
