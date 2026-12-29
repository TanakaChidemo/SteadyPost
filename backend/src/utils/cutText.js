/** The first `max` characters of `text`, never ending halfway through an emoji: Telegram refuses the broken half. */
const cutText = (text, max) => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");

module.exports = { cutText };
