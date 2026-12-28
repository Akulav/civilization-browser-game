/** Applies a server delta in place and returns the (possibly replaced) root. */
export function patch(target: any, d: any): any {
  if (d[0] === 0) return d[1];
  if (d[0] === 1) {
    for (const k in d[1]) target[k] = patch(target[k], d[1][k]);
    for (const k of d[2]) delete target[k];
    return target;
  }
  for (const i in d[1]) target[i] = patch(target[i], d[1][i]);
  target.length = d[2];
  for (const v of d[3]) target.push(v);
  return target;
}
