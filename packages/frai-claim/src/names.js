/** Tool names are compared without regard to case everywhere: proxy, graders, log matching, reports. */
export const toolKey = (name) => String(name ?? '').toLowerCase();
