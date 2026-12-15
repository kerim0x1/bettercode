// Public "Add to Claude" destinations, verified against the connector pages
// at https://claude.com/marketplace/connectors-plugins. CLI discovery supplies
// account access separately. No URL from a tool or server configuration is used.
const listings: ReadonlyArray<
  readonly [name: string, id: string, group: string, description?: string]
> = [
  ["Slack", "597f662f-36de-437e-836e-5a81013cbfbe", "Popular"],
  ["Notion", "69f3a300-cc60-48c4-b237-dfac56530dbf", "Popular"],
  ["Linear", "fa50c30c-9f62-4f94-b851-217868185db6", "Popular"],
  ["Figma", "c758d038-d8eb-4421-b426-9dd68dc7f84a", "Popular"],
  ["HubSpot", "875dee50-9b3f-452b-af8c-fbc839966273", "Popular"],
  [
    "Asana",
    "41aefcf3-a829-45eb-8cee-d90b93912f57",
    "Popular",
    "Organize projects, tasks and deadlines.",
  ],
  [
    "Canva",
    "eb9240f2-e1c1-43c1-828f-0fda40c22e4c",
    "Popular",
    "Find and update designs and presentations.",
  ],
  [
    "Spotify",
    "86925244-b3bb-415b-b7e8-6e3cd1392247",
    "Popular",
    "Find music and organize playlists.",
  ],
  [
    "Atlassian",
    "11ba10d9-477b-4988-bd1c-90a7fa680dc1",
    "Workspace",
    "Work with Jira issues and Confluence pages.",
  ],
  ["Google Drive", "b89f7865-a755-4f86-8062-c3bd651740ce", "Workspace"],
  ["Google Calendar", "2a838eaa-f7b4-4bc2-bd47-c326f3c813c5", "Workspace"],
  ["Gmail", "2701e52f-b826-4aaf-8b25-11f2a97c98b0", "Workspace"],
  [
    "Microsoft 365",
    "ce0c9cda-5ea5-44c5-9cf2-40810dfa6582",
    "Workspace",
    "Find work emails, files and calendar events.",
  ],
  [
    "Box",
    "a5380429-c773-4180-b642-301418240c8c",
    "Workspace",
    "Search and read files shared in Box.",
  ],
  ["Dropbox", "1e4280cc-037c-47f0-9873-56bea1871bdb", "Workspace"],
  ["Intercom", "b2def8dc-ae47-4d46-877a-19b6a6ebb771", "Communication"],
  ["Calendly", "d778b2f9-25f4-42a2-87ab-dbaa896deb1b", "Communication"],
  ["ClickUp", "aa5a2bca-4004-49ea-bc2b-978162587a3a", "Communication"],
  ["Stripe", "de127013-63f1-43d0-8dd2-b6cb5b4e5d1b", "Developer tools"],
  ["Vercel", "7eb42afe-0087-4493-a105-da2b021d5c03", "Developer tools"],
  ["Supabase", "11ca66fc-1e98-49d5-ab9b-7cb4672a8f10", "Developer tools"],
  [
    "Cloudflare Developer Platform",
    "2d60210c-dd92-4be0-b09c-3662f10445c9",
    "Developer tools",
    "Inspect deployments, domains and traffic.",
  ],
  ["Nimble", "41105597-badd-4563-aba3-88fe45348857", "Developer tools"],
]

export const claudeAppSuggestions = listings.map(
  ([name, , group, description]) => ({ name, group, description })
)

export function claudeAppLink(name: string) {
  const match = listings.find(
    ([label]) => label.toLowerCase() === name.trim().toLowerCase()
  )
  return match ? "https://claude.ai/directory/" + match[1] : null
}
