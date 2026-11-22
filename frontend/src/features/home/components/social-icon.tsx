import type { SocialIconName } from "@/config/home";

type SocialIconProps = { name: SocialIconName; className?: string };

/** Brand logos (lucide-react no longer ships brand icons). Paths from Simple Icons. */
export function SocialIcon({ name, className }: SocialIconProps) {
  const common = {
    viewBox: "0 0 24 24",
    fill: "currentColor",
    "aria-hidden": true,
    className,
  } as const;

  switch (name) {
    case "facebook":
      return (
        <svg {...common}>
          <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
        </svg>
      );
    case "linkedin":
      return (
        <svg {...common}>
          <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 1 1 0-4.125 2.062 2.062 0 0 1 0 4.125zM7.119 20.452H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
        </svg>
      );
    case "youtube":
      return (
        <svg {...common}>
          <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
        </svg>
      );
    case "zalo":
      return (
        <svg {...common}>
          <path d="M12 1.5C5.65 1.5.5 5.86.5 11.24c0 3.06 1.67 5.79 4.28 7.57-.13 1.27-.62 2.7-1.73 3.69 2.2-.07 3.99-.9 5.14-1.73 1.21.31 2.49.47 3.81.47 6.35 0 11.5-4.36 11.5-9.74S18.35 1.5 12 1.5z" />
          <text
            x="12"
            y="13.9"
            textAnchor="middle"
            fontSize="6.4"
            fontWeight="800"
            fontFamily="Arial, Helvetica, sans-serif"
            className="fill-[#18231e]"
          >
            Zalo
          </text>
        </svg>
      );
  }
}
