// Entry of the static page: the real network (fetch) and the clock. Everything else is in page.ts and view.ts.
import { fetchTransport } from "../src/github/client";
import { mount } from "./page";

mount({ doc: document, makeTransport: () => fetchTransport(), now: () => new Date().toISOString() });
