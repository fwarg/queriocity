/** Timestamps as Unix seconds: the form the API sends and the raw-SQL columns store. */
export function epochSeconds(d: Date): number
export function epochSeconds(d: Date | null | undefined): number | null
export function epochSeconds(d: Date | null | undefined): number | null {
  return d ? Math.floor(d.getTime() / 1000) : null
}

/** The current time in Unix seconds. */
export const nowSeconds = (): number => Math.floor(Date.now() / 1000)
