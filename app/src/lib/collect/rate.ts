/** How fast a counter grows. 'now' — at this moment: over the last 20 seconds where figures come every 5, over the last
 *  two minutes from an agent that still sends every 30 (it has nothing in the shorter window). */
export const rate = (series: string, over: string) => (over === 'now' ? `(rate(${series}[20s]) or rate(${series}[2m]))` : `rate(${series}[${over}])`)
