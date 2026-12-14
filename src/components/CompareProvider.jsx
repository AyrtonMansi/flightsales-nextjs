"use client";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { listingPath } from '../lib/routes';
import Link from "next/link";
import { useDialog } from "../lib/useDialog";
import { formatPriceFull, formatHours } from "../lib/format";
import { Icons } from "./Icons";
const Context = createContext({ items: [], ready: false, toggle: () => {} });
export const useCompare = () => useContext(Context);
const KEY = "flightsales.compare.v1";
const limitNotice = "Compare up to 3 aircraft. Remove one to add another.";
const fields = [
  "id",
  "title",
  "price",
  "year",
  "manufacturer",
  "model",
  "category",
  "ttaf",
  "eng_hours",
  "city",
  "state",
  "cruise_kts",
  "range_nm",
];
const rows = [
  ["Asking price", (l) => (l.price != null ? formatPriceFull(l.price) : null)],
  ["Year", (l) => l.year],
  ["Type", (l) => l.category],
  ["Location", (l) => [l.city, l.state].filter(Boolean).join(", ")],
  ["Airframe time", (l) => (l.ttaf != null ? formatHours(l.ttaf) : null)],
  [
    "Engine hours (SMOH)",
    (l) => (l.eng_hours != null ? formatHours(l.eng_hours) : null),
  ],
  ["Cruise speed", (l) => (l.cruise_kts ? `${l.cruise_kts} kts` : null)],
  ["Range", (l) => (l.range_nm ? `${l.range_nm} nm` : null)],
];
export default function CompareProvider({ children }) {
  const [items, setItems] = useState([]);
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const ref = useRef(null);
  useDialog({ open, onClose: () => setOpen(false), containerRef: ref });
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || "[]");
      if (Array.isArray(saved))
        setItems(
          saved
            .filter(
              (l) =>
                l && typeof l.id === "string" && typeof l.title === "string",
            )
            .slice(0, 3),
        );
    } catch {}
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready) {
      try {
        localStorage.setItem(KEY, JSON.stringify(items));
      } catch {}
    }
  }, [items, ready]);
  useEffect(() => {
    if (!items.length) setOpen(false);
  }, [items.length]);
  const toggle = (listing) => {
    if (!ready) return;
    if (items.some((l) => l.id === listing.id)) {
      setItems((prev) => prev.filter((l) => l.id !== listing.id));
      setNotice("Aircraft removed from comparison");
    } else if (items.length >= 3)
      setNotice(limitNotice);
    else {
      setItems((prev) => [
        ...prev,
        Object.fromEntries(fields.map((key) => [key, listing[key]])),
      ]);
      setNotice("Aircraft added to comparison");
    }
  };
  return (
    <Context.Provider value={{ items, toggle, ready }}>
      {children}
      {items.length > 0 && (
        <aside className="fs-compare-bar" aria-label="Aircraft comparison">
          <div>
            <strong>{notice === limitNotice ? "Limit reached. Remove one to add another." : items.length + " aircraft selected"}</strong>
            <span>Compare the details that matter.</span>
          </div>
          <button
            className="fs-btn fs-btn-primary"
            onClick={() => setOpen(true)}
          >
            Compare{items.length > 1 ? ` (${items.length})` : ""}
          </button>
          <button
            className="fs-icon-button"
            aria-label="Clear comparison"
            onClick={() => {
              setItems([]);
              setNotice("Comparison cleared");
            }}
          >
            {Icons.x}
          </button>
        </aside>
      )}
      <span className="fs-sr-only" role="status">
        {notice}
      </span>
      {open && (
        <div
          className="fs-compare-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <section
            ref={ref}
            className="fs-compare-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="compare-title"
          >
            <header>
              <div>
                <p className="fs-eyebrow">Your shortlist, side by side</p>
                <h2 id="compare-title">Compare aircraft</h2>
              </div>
              <button
                className="fs-icon-button"
                onClick={() => setOpen(false)}
                aria-label="Close comparison"
              >
                {Icons.x}
              </button>
            </header>
            <p className="fs-form-note">
              Seller-supplied details, captured when selected. Open the listing
              for current information.
            </p>
            <div
              className="fs-compare-scroll"
              tabIndex={0}
              role="region"
              aria-label="Aircraft specifications comparison"
            >
              <table>
                <caption className="fs-sr-only">
                  Selected aircraft specifications
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Aircraft</th>
                    {items.map((l) => (
                      <th key={l.id} scope="col">
                        <Link
                          href={listingPath(l)}
                          onClick={() => setOpen(false)}
                        >
                          {l.title}
                        </Link>
                        <button
                          onClick={() => toggle(l)}
                          aria-label={`Remove ${l.title} from comparison`}
                        >
                          Remove
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([label, value]) => (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      {items.map((l) => (
                        <td key={l.id}>{value(l) || "Not supplied"}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <footer>
              <Link
                href="/buy"
                className="fs-btn fs-btn-secondary"
                onClick={() => setOpen(false)}
              >
                Find more aircraft
              </Link>
              <span>Up to 3 aircraft · Saved on this device</span>
            </footer>
          </section>
        </div>
      )}
    </Context.Provider>
  );
}
