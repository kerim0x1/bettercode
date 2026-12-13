// The SVG shares the two stacks' height, including half a gap at either end.
// This keeps the endpoints on the card centers even with a shorter child list.
export function Connections({
  index,
  count,
  tasks,
}: {
  index: number
  count: number
  tasks: ReadonlyArray<{ id: string; status: string }>
}) {
  const height = count * 120
  const start = (index + 0.5) * 120
  return (
    <svg
      className="fleet-wires"
      aria-hidden="true"
      viewBox={"0 0 64 " + height}
      preserveAspectRatio="none"
    >
      {tasks.map((task, i) => {
        const end = height / 2 + (i - (tasks.length - 1) / 2) * 120
        const bend = Math.sign(end - start) * 9
        const d =
          start === end
            ? "M0 " + start + "H64"
            : "M0 " +
              start +
              "H23 q9 0 9 " +
              bend +
              " V" +
              (end - bend) +
              " q0 " +
              bend +
              " 9 " +
              bend +
              " H64"
        return (
          <path
            key={task.id}
            data-status={task.status}
            d={d}
            pathLength={1}
            vectorEffect="non-scaling-stroke"
          />
        )
      })}
    </svg>
  )
}
