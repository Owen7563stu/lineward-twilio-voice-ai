import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "LineWard | Twilio ConversationRelay Field Dispatch Desk",
  description:
    "Municipal utility and substation voice dispatch agent built on Twilio ConversationRelay with mid-sentence barge-in recovery, two-step read-back locks, DTMF fallback, and X-Twilio-Signature verification.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#0b0e11] text-[#e7edf4]">
        {children}
      </body>
    </html>
  );
}
