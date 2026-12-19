import { describe, expect, test } from "bun:test";
import { ClientMessage, PROTOCOL_VERSION, SERVER_MESSAGE_TYPES, isServerMessage } from "./index.js";

describe("protocol version", () => {
  test("hello may carry it, and scripts may leave it out", () => {
    expect(ClientMessage.parse({ t: "hello", protocol: PROTOCOL_VERSION }).t).toBe("hello");
    expect(ClientMessage.parse({ t: "hello" }).t).toBe("hello");
    expect(ClientMessage.safeParse({ t: "hello", protocol: "1" }).success).toBe(false);
  });
});

describe("isServerMessage", () => {
  test("accepts every known type, refuses junk and unknown types", () => {
    for (const t of Object.keys(SERVER_MESSAGE_TYPES)) expect(isServerMessage({ t })).toBe(true);
    for (const bad of [null, 3, "x", {}, { t: 1 }, { t: "brand_new" }, { t: "__proto__" }, { t: "toString" }]) expect(isServerMessage(bad)).toBe(false);
  });
});
