import React from 'react';

interface AppCurrencyBadgeProps {
  size?: number;
  className?: string;
}

export default function AppCurrencyBadge({ size = 18, className = '' }: AppCurrencyBadgeProps) {
  return (
    <span
      style={{ width: size, height: size }}
      aria-label="Coin"
      className={`inline-flex items-center justify-center rounded-full shrink-0 select-none ${className}`}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-full block"
      >
        <circle cx="12" cy="12" r="11" fill="#F59E0B" />
        <circle cx="12" cy="12" r="8.5" fill="#FBBF24" stroke="#D97706" strokeWidth="1.2" />
        <text
          x="12"
          y="16.2"
          textAnchor="middle"
          fill="#78350F"
          fontSize="12.5"
          fontWeight="900"
          fontFamily="Plus Jakarta Sans, Arial, sans-serif"
        >
          ₹
        </text>
      </svg>
    </span>
  );
}
