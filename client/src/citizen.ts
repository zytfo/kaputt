const KEY = 'kaputt.citizen_id'

/** Anonymous citizen id, generated once per browser and kept in localStorage. */
export function getCitizenId(): string {
  let id = localStorage.getItem(KEY)
  if (!id) {
    id = crypto.randomUUID()
    localStorage.setItem(KEY, id)
  }
  return id
}
