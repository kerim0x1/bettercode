import { useEffect, useRef, useState, type RefObject } from "react"
import {
  ArrowRight,
  Check,
  Copy,
  ThumbsUp,
  ThumbsDown,
  ChevronDown,
  Globe,
  RotateCcw,
  Search,
  X,
} from "lucide-react"
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover"
import { Button } from "@/components/ui/button"
import { Mark } from "./marks"
import {
  addTurn,
  replaySample,
  useSampleId,
  useDemo,
  type Example,
} from "./demo"

type Source = [name: string, title: string, sample: string]
const lisbon: Source[] = [
  [
    "Notion",
    "Offsite plan – shortlist and budget",
    "12 people · 3 nights · €3,200 accommodation budget.",
  ],
  [
    "Slack",
    "#team-offsite – who can make which dates",
    "14–16 May works for the team. Jonas joins the second day.",
  ],
  [
    "Wikipedia",
    "Alfama – the oldest district of Lisbon",
    "The shortlist includes the historic streets between the castle and the waterfront.",
  ],
  [
    "Google Flights",
    "Direct flights to Lisbon",
    "The Berlin and Munich arrivals in the draft itinerary both land before 10:30.",
  ],
  [
    "Airbnb",
    "Two houses in Alfama",
    "Two nearby houses for 12 guests. The sample quote is €2,880 for three nights.",
  ],
  [
    "Booking.com",
    "Hotel group quote",
    "The sample group rate is €3,600 for three nights, including breakfast.",
  ],
  [
    "X",
    "@lisbonguide",
    "A quiet morning walk through Alfama is on the agenda.",
  ],
]
const budget: Source[] = [
  [
    "Pulse",
    "Usage dashboard – last 30 days",
    "68,400 tokens, up 18.6% from the previous period.",
  ],
  [
    "Notion",
    "Monthly budget and limits",
    "The team set a monthly cap of 100,000 tokens.",
  ],
  [
    "Analytics",
    "Token breakdown by model",
    "Claude Sonnet 46% · GPT-5.4 32% · Claude Haiku 22%.",
  ],
  [
    "Slack",
    "#engineering – weekly report",
    "We used 19,200 tokens in the last seven days.",
  ],
  [
    "Report",
    "Model usage export",
    "The top two models account for 78% of all tokens.",
  ],
  [
    "GitHub",
    "Usage dashboard pull request",
    "The date switch selects either seven or thirty days of data.",
  ],
  [
    "Git",
    "Usage calculation",
    "The monthly report counts input and output tokens for each model.",
  ],
]

function Reference({
  source,
  index,
  variant = "tile",
  extra = false,
}: {
  source: Source
  index: number
  variant?: "tile" | "tag" | "ref"
  extra?: boolean
}) {
  const [name, title, excerpt] = source
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className={"research-" + variant}
          aria-label={name + " – " + title}
        >
          {variant === "tile" ? (
            <>
              <span>
                <Mark name={name} />
                {name}
                <small>{index + 1}</small>
              </span>
              <strong>{title}</strong>
            </>
          ) : variant === "tag" ? (
            <>
              <Mark name={name} />
              {name}{" "}
              <span>
                –{" "}
                {name === "Airbnb"
                  ? "Alfama"
                  : name === "Google Flights"
                    ? "LIS"
                    : name === "Booking.com"
                      ? "Lisbon"
                      : name === "Wikipedia"
                        ? "Lisbon"
                        : title.split(" – ")[0]}
              </span>
            </>
          ) : (
            <>
              {name}
              {extra ? " +1" : ""}
            </>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="citation-detail" sideOffset={7} align="start">
        <div>
          <Mark name={name} />
          {name}
          <small>Demo source {index + 1}</small>
        </div>
        <strong>{title}</strong>
        <p>{excerpt}</p>
      </PopoverContent>
    </Popover>
  )
}

function Thinking({
  sources,
  travel,
  running,
}: {
  sources: Source[]
  travel: boolean
  running: boolean
}) {
  const [all, expand] = useState(false)
  return (
    <div className="thinking-rail">
      <div>
        <Globe />
        Searched
      </div>
      <div className="thinking-tags">
        {(all ? sources : sources.slice(0, 4)).map((s, i) => (
          <Reference key={s[0]} source={s} index={i} variant="tag" />
        ))}
        <button onClick={() => expand(!all)}>
          {all ? "Show less" : "Show 3 more"}
        </button>
      </div>
      <div>
        Reading 7 sources {travel ? "about the trip" : "from the workspace"}
      </div>
      <div data-current={running}>
        {travel
          ? "Comparing flights and hotels"
          : "Comparing monthly usage and model shares"}
      </div>
    </div>
  )
}

export function AnswerActions({
  text,
  body,
}: {
  text: string
  body?: RefObject<HTMLDivElement | null>
}) {
  const [copied, mark] = useState(false)
  const [rating, rate] = useState("")
  return (
    <div className="answer-actions">
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label="Copy response"
        title="Copy response"
        onClick={async () => {
          const content = body?.current?.innerText || text
          await navigator.clipboard.writeText(content)
          mark(true)
          setTimeout(() => mark(false), 1400)
        }}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
      {(
        [
          ["Helpful", ThumbsUp],
          ["Not helpful", ThumbsDown],
        ] as const
      ).map(([name, Icon]) => (
        <Button
          variant="ghost"
          size="icon-xs"
          key={name}
          title={name}
          aria-label={name}
          aria-pressed={name === rating}
          onClick={() => rate(rating === name ? "" : name)}
        >
          <Icon />
        </Button>
      ))}
    </div>
  )
}

export function ResearchAnswer({ chat }: { chat: Example }) {
  const body = useRef<HTMLDivElement>(null)
  const travel = chat.research === "lisbon"
  const sources = travel ? lisbon : budget
  const [more, setMore] = useState(false)
  const [thinking, inspect] = useState(false)
  const id = useSampleId()
  const running = useDemo((s) => id !== null && s.replays[id] !== undefined)
  useEffect(() => {
    if (!running) inspect(false)
  }, [running])
  const cite = (phrase: string, index: number, extra = false) => (
    <span className="cited-phrase">
      {phrase}{" "}
      <Reference
        variant="ref"
        source={sources[index]!}
        index={index}
        extra={extra}
      />
    </span>
  )
  const related = travel
    ? "Compare the houses with the hotel"
    : "How does the last week compare?"
  const followup = travel
    ? "The houses cost €720 less than the hotel, or €60 less per person. The hotel includes breakfast and the houses have shared spaces for the team."
    : "The last seven days averaged 2,743 tokens a day, about 20% above the 30-day average of 2,280."
  return (
    <section className="research-answer">
      <h2>{chat.prompt}</h2>
      <div className="research-sources">
        {sources.slice(0, more ? 6 : 3).map((s, i) => (
          <Reference key={s[0]} source={s} index={i} />
        ))}
        <button
          className="show-sources"
          aria-expanded={more}
          aria-label={more ? "Fewer sources" : "3 more sources"}
          onClick={() => setMore(!more)}
        >
          {more ? <X /> : "+3"}
          <small>{more ? "less" : "more"}</small>
        </button>
      </div>
      <div className="answer-bar">
        <span className="answer-orb" aria-hidden="true" />
        {running ? "Researching" : "Answer"}
        <button aria-expanded={thinking} onClick={() => inspect(!thinking)}>
          <ChevronDown />
          Thinking {chat.seconds}s
        </button>
      </div>
      {thinking && (
        <Thinking sources={sources} running={running} travel={travel} />
      )}
      {running ? (
        <div className="research-wait" role="status">
          <Search />
          Checking sources…
          <button
            onClick={() => {
              if (id !== null) replaySample(id, 0)
              inspect(false)
            }}
          >
            Skip
          </button>
        </div>
      ) : (
        <div ref={body} className="answer-prose">
          {travel ? (
            <>
              <p>
                <b>Alfama</b> is the best fit for the 12-person offsite. It’s
                walkable, quiet in the mornings and within the{" "}
                {cite("budget you set", 0, true)}.
              </p>
              <ul>
                <li>
                  <b>Dates</b> · 14–16 May works for everyone. Jonas joins on
                  {cite("day two", 1)}.
                </li>
                <li>
                  <b>Stay</b> · Two linked houses in Alfama cost €2,880 for
                  three nights, about 20% less than {cite("the hotel", 4, true)}
                  .
                </li>
                <li>
                  <b>Flights</b> · Direct flights from Berlin and Munich land
                  before 10:30, so day one can start {cite("after lunch", 3)}.
                </li>
              </ul>
              <p>The team’s shortlist has one May {cite("weekend left", 4)}.</p>
            </>
          ) : (
            <>
              <p>
                Pulse used <b>68,400 of 100,000 tokens</b> this month. That
                leaves 31,600 tokens in the {cite("team budget", 1, true)}.
              </p>
              <ul>
                <li>
                  <b>Usage</b> rose 18.6% compared with the previous{" "}
                  {cite("30 days", 0)}.
                </li>
                <li>
                  <b>Claude Sonnet</b> accounted for 46% of tokens, followed by
                  GPT-5.4 at 32% and {cite("Claude Haiku at 22%", 2)}.
                </li>
                <li>
                  <b>Last week</b> the team used 19,200 tokens, about{" "}
                  {cite("2,743 per day", 3)}.
                </li>
              </ul>
              <p>
                At that pace, the remaining budget would last about{" "}
                <b>11 days</b>.
              </p>
            </>
          )}
        </div>
      )}
      <footer>
        {!running && <AnswerActions text={chat.result} body={body} />}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Replay demo"
          title="Replay demo"
          disabled={running}
          onClick={() => {
            inspect(true)
            if (id !== null) replaySample(id, 5)
          }}
        >
          <RotateCcw />
        </Button>
        <span>{running ? "Working…" : "Answered in 3.4s"}</span>
      </footer>
      {!running && (
        <div className="answer-related">
          <small>Related</small>
          <button onClick={() => addTurn(related, followup)}>
            {related}
            <ArrowRight />
          </button>
        </div>
      )}
    </section>
  )
}
