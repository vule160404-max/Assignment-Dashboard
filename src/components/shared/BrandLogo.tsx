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
          <rect x="1.5" y="1.5" width="37" height="37" rx="10" fill="#FFFFFF" />
          <g transform="translate(4 4) scale(0.8)">
            <path
              d="M13.5 16.5V11.8C13.5 8.1 16.4 5.2 20 5.2C23.6 5.2 26.5 8.1 26.5 11.8V16.5"
              stroke="#0F479A"
              strokeWidth="4.4"
              strokeLinecap="butt"
            />
            <path
              d="M6.8 18.6C6.4 16.4 8.1 14.5 10.3 14.5H29.7C31.9 14.5 33.6 16.4 33.2 18.6L30.8 31.6C30.4 33.6 28.7 35 26.6 35H13.4C11.3 35 9.6 33.6 9.2 31.6L6.8 18.6Z"
              fill="#0A2458"
            />
            <path d="M20 19.2L24.5 30.2H21.4L20 26.7L18.6 30.2H15.5L20 19.2Z" fill="#FFFFFF" />
            <circle cx="20" cy="22.1" r="2.65" fill="#38B6EE" />
          </g>
        </svg>
      ) : (
        <svg
          viewBox="0 0 40 40"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
          className={`${iconBoxClass} shrink-0 drop-shadow-[0_2px_4px_rgba(10,36,88,0.14)]`}
        >
          <path
            d="M13.5 16.5V11.8C13.5 8.1 16.4 5.2 20 5.2C23.6 5.2 26.5 8.1 26.5 11.8V16.5"
            stroke="#0F479A"
            strokeWidth="4.4"
            strokeLinecap="butt"
          />
          <path
            d="M6.8 18.6C6.4 16.4 8.1 14.5 10.3 14.5H29.7C31.9 14.5 33.6 16.4 33.2 18.6L30.8 31.6C30.4 33.6 28.7 35 26.6 35H13.4C11.3 35 9.6 33.6 9.2 31.6L6.8 18.6Z"
            fill="#0A2458"
          />
          <path d="M20 19.2L24.5 30.2H21.4L20 26.7L18.6 30.2H15.5L20 19.2Z" fill="#FFFFFF" />
          <circle cx="20" cy="22.1" r="2.65" fill="#38B6EE" />
        </svg>
      )}
      {showWordmark && (
        <span
          className={`${textClass} font-serif font-semibold tracking-[-0.025em] leading-none whitespace-nowrap pt-0.5`}
        >
          <span className={isDark ? 'text-[#FFFFFF]' : 'text-[#0A162E]'}>Assign</span>
          <em className={`italic ${isDark ? 'text-[#93C5FD]' : 'text-[#12489B]'}`}>
            Mart
          </em>
        </span>
      )}
    </span>
  );
}
