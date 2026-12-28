/** Hides a heading while the list ends before most of the row below it, so it never names nothing. It keeps its room. */
export function hideLoneHeadings(list: HTMLElement) {
  const { bottom } = list.getBoundingClientRect()
  for (const heading of list.querySelectorAll<HTMLElement>("[data-heading]")) {
    const row = (heading.nextElementSibling as HTMLElement).getBoundingClientRect()
    heading.style.visibility = row.top + row.height / 2 > bottom ? "hidden" : ""
  }
}
