import "@fontsource-variable/roboto";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import "./foundation.css";
import { Providers } from "@/components/providers";

export const metadata: Metadata = {
  title: "HNU DASH",
  description: "HNU DASH web management application",
};

type RootLayoutProps = Readonly<{
  children: ReactNode;
}>;

export default function RootLayout({ children }: RootLayoutProps) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}

