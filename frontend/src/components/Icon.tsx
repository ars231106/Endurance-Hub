import { GLYPHS, type IconName } from "./glyphs";

interface Props { name: IconName; className?: string; title?: string }

// Colour and size come from the parent element.
export function Icon({ name, className = "", title }: Props) {
  return (
    <svg className={`ic ${className}`} viewBox="0 0 24 24">
      {title && <title>{title}</title>}
      {GLYPHS[name]}
    </svg>
  );
}
