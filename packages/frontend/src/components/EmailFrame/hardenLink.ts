type LinkElement = Pick<Element, "localName" | "hasAttribute" | "setAttribute">;

export const hardenLink = (element: LinkElement) => {
  if (
    (element.localName === "a" || element.localName === "area") &&
    (element.hasAttribute("href") || element.hasAttribute("xlink:href"))
  ) {
    element.setAttribute("target", "_blank");
    element.setAttribute("rel", "noopener noreferrer");
  }
};
