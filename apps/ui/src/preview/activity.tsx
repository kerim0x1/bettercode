import { useState } from "react"
import { ArrowRight, BookText, ChevronDown, GitBranch } from "lucide-react"
import { DotMark, Mark } from "./marks"

const events = [
  {
    role: "Builder",
    verb: "read the brief in",
    service: "Slack",
    link: "#pricing-launch",
    detail:
      "Goal · Introduce the Pro and Team tiers with a monthly and annual switch.",
  },
  {
    role: "Builder",
    verb: "pulled the frames from",
    service: "Figma",
    link: "Pricing / Desktop",
    detail:
      "The design includes desktop and mobile layouts and a comparison table.",
  },
  {
    role: "Builder",
    verb: "handed checkout and copy to two sub-agents",
    service: "",
    link: "",
    detail:
      "Checkout owns the plan IDs. Copy owns the feature list and call to action.",
  },
  {
    role: "Checkout agent",
    verb: "set up the plans in",
    service: "Stripe",
    link: "Pro · Team",
    detail: "The test checkout now accepts both monthly and annual billing.",
  },
  {
    role: "Copy agent",
    verb: "drafted plan copy in",
    service: "Notion",
    link: "Pricing copy",
    detail:
      "Both plans include a short description, three benefits and a trial link.",
  },
]
export function Activity() {
  const [active, select] = useState<number | null>(null)
  const [checkpoint, restore] = useState(false)
  return (
    <div className="activity-stack">
      <section className="work-slab activity">
        <header>
          <b>Activity</b> Ship the pricing page
          <small>{checkpoint ? "At checkpoint" : "Working"}</small>
        </header>
        <section>
          {[0, 1].map((group) => (
            <div key={group} className="activity-part">
              <h4>
                {group === 0 ? (
                  "Plan"
                ) : (
                  <>
                    <svg
                      className="activity-fork"
                      aria-hidden="true"
                      viewBox="0 0 32 36"
                      preserveAspectRatio="none"
                    >
                      <path
                        d="M1 0 V5 C1 21 15 10 15 29 V36 M1 5 C1 24 30 9 30 29 V36"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.4"
                      />
                    </svg>
                    Build
                  </>
                )}
              </h4>
              {events.map(
                (ev, i) =>
                  (group === 0 ? i < 3 : i >= 3) && (
                    <button
                      key={i}
                      onClick={() => select(active === i ? null : i)}
                      aria-expanded={active === i}
                      data-point={i}
                    >
                      <span>
                        <DotMark tone={i < 3 ? 2 : i === 3 ? 0 : 3} />{" "}
                        <b>{ev.role}</b> {ev.verb}{" "}
                        {ev.service && (
                          <strong>
                            <Mark name={ev.service} />
                            {ev.link}
                          </strong>
                        )}
                      </span>
                      <time>9:{12 + i} AM</time>
                    </button>
                  )
              )}
            </div>
          ))}
          {active !== null && (
            <div className="event-detail">{events[active]!.detail}</div>
          )}
        </section>
      </section>
      <section className="work-slab checkpoints">
        <header>
          <GitBranch />
          <b>Checkpoints</b> Ship the pricing page
          <small>1 checkpoint · $0.02</small>
        </header>
        <section>
          <button
            onClick={() => restore(!checkpoint)}
            aria-expanded={checkpoint}
          >
            <i />
            <Mark name="Slack" />
            Read the brief<time>0:09</time>
          </button>
          {checkpoint && <p>{events[0]!.detail}</p>}
        </section>
      </section>
      <section className="work-slab ledger">
        <header>
          <BookText />
          <b>Ledger</b> Launch agent
          <small>
            <b>1</b> change
          </small>
        </header>
        <section>
          <details>
            <summary>
              <span>
                <Mark name="GitHub" />
              </span>
              <div>
                <b>Merged PR #482</b> Pricing page v2{" "}
                <small>
                  <del>pricing-v2</del>
                  <ArrowRight />
                  main
                </small>
              </div>
              <time>just now · GitHub</time>
              <ChevronDown />
            </summary>
            <p>
              The launch agent merged the reviewed layout and billing changes
              into main. All 12 sample checks passed.
            </p>
          </details>
        </section>
      </section>
    </div>
  )
}
