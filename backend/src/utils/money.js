const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

// Formats a numeric string as rupees for messages only; never use the result in calculations.
export const formatInr = (numericString) =>
  inr.format(Number(numericString)).replace(/\.00$/, "");
