/**
 * The app's own icon set, drawn on a 24 px grid and coloured by the text
 * colour. Objects are solid shapes; arrows and controls are plain strokes.
 */
const solid = {
  width: 24,
  height: 24,
  viewBox: "0 0 24 24",
  fill: "currentColor",
  "aria-hidden": true,
};
const line = {
  width: 24,
  height: 24,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2.2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

/** Plan tab: a map pin. */
export const RouteIcon = () => (
  <svg {...solid}>
    <path fillRule="evenodd" d="M12 2a7 7 0 0 0-7 7c0 5.200 7 13 7 13s7-7.800 7-13a7 7 0 0 0-7-7zm0 9.600a2.600 2.600 0 1 1 0-5.200 2.600 2.600 0 0 1 0 5.200z" />
  </svg>
);
export const PinIcon = RouteIcon;

/** Trips tab: a list of entries. */
export const ListIcon = () => (
  <svg {...solid}>
    <path fillRule="evenodd" d="M6 2h12a2 2 0 0 1 2 2v18l-3-2-2.500 2-2.500-2-2.500 2L7 20l-3 2V4a2 2 0 0 1 2-2zm2 5v2h8V7H8zm0 4v2h8v-2H8zm0 4v2h5v-2H8z" />
  </svg>
);

export const CarIcon = () => (
  <svg {...solid}>
    <path fillRule="evenodd" d="M6.400 5.300A2 2 0 0 1 8.300 4h7.400a2 2 0 0 1 1.900 1.300L19.400 10A2.500 2.500 0 0 1 21 12.300V18a1 1 0 0 1-1 1h-1.500a1 1 0 0 1-1-1v-1h-11v1a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5.700A2.500 2.500 0 0 1 4.600 10l1.800-4.700zM8.300 6l-1.400 3.800h10.200L15.700 6H8.300zM7 14.700a1.300 1.300 0 1 0 0-2.600 1.300 1.300 0 0 0 0 2.600zm10 0a1.300 1.300 0 1 0 0-2.600 1.300 1.300 0 0 0 0 2.600z" />
  </svg>
);

export const PersonIcon = () => (
  <svg {...solid}>
    <circle cx="12" cy="7.500" r="4.500" />
    <path d="M3.500 21c0-4.400 3.800-7 8.500-7s8.500 2.600 8.500 7v1h-17v-1z" />
  </svg>
);

export const PeopleIcon = () => (
  <svg {...solid}>
    <circle cx="8.500" cy="8" r="3.800" />
    <path d="M1.500 20c0-3.700 3.100-6 7-6s7 2.300 7 6v1h-14v-1z" />
    <path d="M15.200 11.700a3.800 3.800 0 0 0 0-7.400 5.800 5.800 0 0 1 0 7.400zM17.500 21v-1c0-2-.700-3.700-1.900-5 3.800.300 6.900 2.200 6.900 5v1h-5z" />
  </svg>
);

/** Pace: a speed dial. */
export const GaugeIcon = () => (
  <svg {...solid}>
    <path fillRule="evenodd" d="M12 4a10 10 0 0 0-8.700 15h17.400A10 10 0 0 0 12 4zm4.900 5.500-3.300 5.200a1.900 1.900 0 1 1-1.600-1l3.200-5.300 1.700 1.100z" />
  </svg>
);

/** Purpose of the trip. */
export const FlagIcon = () => (
  <svg {...solid}>
    <path d="M5 2h2v1h11.500a.800.800 0 0 1 .700 1.200L17 8l2.200 3.800a.800.800 0 0 1-.700 1.200H7v9H5V2z" />
  </svg>
);

export const ClockIcon = () => (
  <svg {...line}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3.200 2" />
  </svg>
);

/** The assistant: a four-point star. */
export const SparkIcon = () => (
  <svg {...solid}>
    <path d="M11 2.500c.300 4.600 2.900 7.200 7.500 7.500v2c-4.600.300-7.200 2.900-7.500 7.500H9c-.300-4.600-2.900-7.200-7.500-7.500v-2C6.100 9.700 8.700 7.100 9 2.500h2zM19.500 15c.200 1.900 1.100 2.800 3 3v1.500c-1.900.200-2.800 1.100-3 3H18c-.200-1.900-1.100-2.800-3-3V18c1.900-.200 2.800-1.100 3-3h1.500z" />
  </svg>
);

export const ChevronIcon = () => (
  <svg {...line} width={18} height={18}>
    <path d="M9 6l6 6-6 6" />
  </svg>
);
export const BackIcon = () => (
  <svg {...line}>
    <path d="M20 12H5M11 5l-7 7 7 7" />
  </svg>
);
export const CloseIcon = () => (
  <svg {...line}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);
export const SendIcon = () => (
  <svg {...line}>
    <path d="M12 19V5M5 12l7-7 7 7" />
  </svg>
);
export const PlusIcon = () => (
  <svg {...line}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const SwapIcon = () => (
  <svg {...line}>
    <path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3" />
  </svg>
);
export const ReturnIcon = () => (
  <svg {...line}>
    <path d="M9 7L4 12l5 5" />
    <path d="M4 12h11a5 5 0 0 1 5 5v2" />
  </svg>
);

export const StarIcon = () => (
  <svg {...solid}>
    <path d="M12 2.500l2.900 6 6.600.900-4.800 4.600 1.200 6.500L12 17.400l-5.900 3.100 1.200-6.500-4.800-4.600 6.600-.900z" />
  </svg>
);

export const ShareIcon = () => (
  <svg {...line}>
    <path d="M12 15V4M7.500 8L12 3.500 16.500 8" />
    <path d="M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7" />
  </svg>
);

export const LinkIcon = () => (
  <svg {...line}>
    <path d="M10 14a4 4 0 0 0 5.700 0l3.200-3.200a4 4 0 0 0-5.700-5.700L12 6.300" />
    <path d="M14 10a4 4 0 0 0-5.700 0l-3.200 3.200a4 4 0 0 0 5.700 5.700l1.200-1.200" />
  </svg>
);

/** Explore tab: a compass. */
export const CompassIcon = () => (
  <svg {...solid}>
    <path fillRule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.500 5.500-2.700 6.300-6.300 2.700 2.700-6.300 6.300-2.700zM12 10.700a1.300 1.300 0 1 0 0 2.600 1.300 1.300 0 0 0 0-2.600z" />
  </svg>
);

/* What happens at a stop. */

export const BoltIcon = () => (
  <svg {...solid}>
    <path d="M14 2 4 13.500h6.500L9.500 22 20 10h-6.800z" />
  </svg>
);

/** Food: a fork and a knife. */
export const FoodIcon = () => (
  <svg {...solid}>
    <path d="M5 2h1.600v6h1.100V2h1.600v6h1.100V2H12v7a3 3 0 0 1-2.200 2.900V22H7.200V11.900A3 3 0 0 1 5 9V2zM19 2v20h-2.600v-7H14V8c0-3.300 2.200-6 5-6z" />
  </svg>
);

/** Overnight stay: a bed. */
export const BedIcon = () => (
  <svg {...solid}>
    <path d="M2 4h2.500v10H11V8h7a4 4 0 0 1 4 4v8h-2.500v-3h-15v3H2V4z" />
    <circle cx="7.800" cy="10.500" r="2.400" />
  </svg>
);

/** Rest break: a cup. */
export const CupIcon = () => (
  <svg {...solid}>
    <path fillRule="evenodd" d="M3 9h14v1h1.500a3.500 3.500 0 0 1 0 7h-2.100A7 7 0 0 1 3 14V9zm14 3v3h1.500a1.500 1.500 0 0 0 0-3H17zM3 20h14v2H3v-2zM6 2h2v5H6V2zm5 0h2v5h-2V2z" />
  </svg>
);

/** The traveller's own charger: a house with a bolt. */
export const HomeChargerIcon = () => (
  <svg {...solid}>
    <path fillRule="evenodd" d="M12 2 2 10.500V22h20V10.500L12 2zm1.200 6.500L8 15.200h3.200l-.600 4.800 5.400-7h-3.400z" />
  </svg>
);

/** A stay without charging: a house. */
export const HomeIcon = () => (
  <svg {...solid}>
    <path d="M12 2 2 10.500V22h7v-7h6v7h7V10.500z" />
  </svg>
);

/** The app's mark: a kilometre stone. */
export const BrandMark = () => (
  <svg width={22} height={26} viewBox="0 0 22 26" aria-hidden="true">
    <path d="M2 25V10a9 9 0 0 1 18 0v15z" fill="#fff" stroke="#111" strokeWidth="2" />
    <path d="M2 13v-3a9 9 0 0 1 18 0v3z" fill="#f4c20d" stroke="#111" strokeWidth="2" />
  </svg>
);
