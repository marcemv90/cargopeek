// "1 package", "3 packages": the number with the form of the noun that fits it.
export const plural = (n: number, one: string, many: string): string => `${n.toLocaleString()} ${n === 1 ? one : many}`;
