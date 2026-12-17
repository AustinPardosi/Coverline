import Image from "next/image";
import logo from "../../design-system/assets/Logos/coverline-logo.svg";
import logoReverse from "../../design-system/assets/Logos/coverline-logo-reverse.svg";

/** The lockup as drawn in the design system: `reverse` on ink or brand grounds. Never recoloured or retyped. */
export function Logo({ reverse = false, className }: { reverse?: boolean; className?: string }) {
  return <Image src={reverse ? logoReverse : logo} alt="Coverline" className={className} priority />;
}
