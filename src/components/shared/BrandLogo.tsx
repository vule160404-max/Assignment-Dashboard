interface BrandLogoProps {
  size?: 'xs' | 'sm' | 'md';
  theme?: 'light' | 'dark';
  showWordmark?: boolean;
  className?: string;
}

export function BrandLogo({
  size = 'sm',
  theme = 'light',
  showWordmark = true,
  className = '',
}: BrandLogoProps) {
  const isDark = theme === 'dark';

  const iconBoxClass =
    size === 'md'
      ? 'w-10 h-10 sm:w-11 sm:h-11'
      : size === 'xs'
      ? 'w-[27px] h-[27px]'
      : 'w-8 h-8 sm:w-9 sm:h-9';

  const textClass =
    size === 'md'
      ? 'text-[22px] sm:text-[24px]'
      : size === 'xs'
      ? 'text-[18.5px] sm:text-[19px]'
      : 'text-[19px] sm:text-[20px]';

  return (
    <span className={`inline-flex items-center gap-2.5 shrink-0 select-none ${className}`}>
      {isDark ? (
        <svg
          viewBox="0 0 40 40"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
          className={`${iconBoxClass} shrink-0 drop-shadow-[0_2px_6px_rgba(0,0,0,0.22)]`}
        >
          <rect x="2" y="2" width="36" height="36" rx="10" fill="#FFFFFF" />
          <path d="M20 6.8L29.8 21.8L25.6 31.8H14.4L10.2 21.8L20 6.8Z" fill="#0B2559" />
          <rect x="19" y="6.8" width="2" height="10.2" fill="#FFFFFF" />
          <path d="M20 15.8L24 20.8L20 25.8L16 20.8L20 15.8Z" fill="#2563EB" />
          <rect x="12.8" y="27.4" width="14.4" height="2.2" fill="#FFFFFF" />
        </svg>
      ) : (
        <svg
          viewBox="0 0 40 40"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
          className={`${iconBoxClass} shrink-0 drop-shadow-[0_2px_4px_rgba(11,37,89,0.12)]`}
        >
          <rect x="2" y="2" width="36" height="36" rx="10" fill="#0B2559" />
          <path d="M20 6.8L29.8 21.8L25.6 31.8H14.4L10.2 21.8L20 6.8Z" fill="#FFFFFF" />
          <rect x="19" y="6.8" width="2" height="10.2" fill="#0B2559" />
          <path d="M20 15.8L24 20.8L20 25.8L16 20.8L20 15.8Z" fill="#12489B" />
          <rect x="12.8" y="27.4" width="14.4" height="2.2" fill="#0B2559" />
        </svg>
      )}
      {showWordmark && (
        <span
          className={`${textClass} font-serif font-semibold tracking-[-0.025em] leading-none whitespace-nowrap pt-0.5`}
        >
          <span className={isDark ? 'text-[#FFFFFF]' : 'text-[#0A162E]'}>Assign</span>
          <em className={`italic ${isDark ? 'text-[#93C5FD]' : 'text-[#12489B]'}`}>
            Track
          </em>
        </span>
      )}
    </span>
  );
}
