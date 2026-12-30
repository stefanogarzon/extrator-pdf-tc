/** Digits of a value, without the units, so two readings can be compared. */
export const digitsOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[cm]m?\s?[2²](?!\d)/g, " ")
    .replace(/\D/g, "");

/** True when the second reading holds the same digits as the first. */
export const sameDigits = (first: string, second: string) => {
  const wanted = digitsOf(first);
  return wanted.length > 0 && digitsOf(second).includes(wanted);
};
