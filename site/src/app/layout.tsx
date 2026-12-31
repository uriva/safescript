import type { Metadata } from "next";
import { DM_Sans, JetBrains_Mono } from "next/font/google";
import Script from "next/script";
import { ThemeProvider } from "@/components/theme-provider";
import { DEFAULT_OG_IMAGE, ogImage } from "@/lib/og";
import "./globals.css";

const safeJsonForScript = (value: string): string =>
  JSON.stringify(value).replaceAll("<", "\\u003c");

const posthogKey =
  process.env.NEXT_PUBLIC_POSTHOG_KEY ||
  "phc_yM7AJUm6UxfgLxH76is7Kgfcd9nSrTdv7b8Lm6pxcnLx";
const posthogHost =
  process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";

const posthogSnippet = `!function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.crossOrigin="anonymous",p.async=!0,p.src=s.api_host.replace(".i.posthog.com","-assets.i.posthog.com")+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="init capture register register_once register_for_session unregister unregister_for_session getFeatureFlag getFeatureFlagPayload isFeatureEnabled getFeatureFlagResult reloadFeatureFlags updateFlags updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures on onFeatureFlags onSurveysLoaded onSessionId getSurveys getActiveMatchingSurveys renderSurvey displaySurvey cancelPendingSurvey canRenderSurvey canRenderSurveyAsync identify setPersonProperties group reset get_distinct_id getSessionId getGroups get_session_id get_session_replay_url projection_id save_session_replay_pass as_patch expiry policy_id".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);posthog.init(${safeJsonForScript(posthogKey)},{api_host:${safeJsonForScript(posthogHost)},person_profiles:"identified_only"});`;

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
});

const dmSans = DM_Sans({
  variable: "--font-sans",
  subsets: ["latin"],
});

const siteUrl = "https://safescript.cc";
const title = "safescript — Safe AI Agent Language & Mini-App Runtime";
const description =
  "Turing-incomplete language for AI agents with static verification and zero VM overhead. Run in-process or deploy provably safe mini apps live on SafeApp.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title,
  description,
  openGraph: {
    title,
    description,
    url: siteUrl,
    siteName: "safescript",
    type: "website",
    locale: "en_US",
    images: [ogImage(DEFAULT_OG_IMAGE, title)],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: [DEFAULT_OG_IMAGE],
  },
  icons: {
    icon:
      "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>😌</text></svg>",
  },
};

const RootLayout = ({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) => (
  <html
    lang="en"
    className={`${dmSans.variable} ${jetbrainsMono.variable} h-full`}
    suppressHydrationWarning
  >
    <body className="min-h-full flex flex-col antialiased">
      <ThemeProvider
        attribute="class"
        defaultTheme="dark"
        enableSystem
        disableTransitionOnChange
      >
        {children}
      </ThemeProvider>
      <Script
        id="posthog-init"
        strategy="afterInteractive"
        dangerouslySetInnerHTML={{ __html: posthogSnippet }}
      />
    </body>
  </html>
);

export { RootLayout as default };
