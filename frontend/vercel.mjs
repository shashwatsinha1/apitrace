const renderApiUrl = process.env.RENDER_API_URL?.replace(/\/$/, "")

if (!renderApiUrl) {
  throw new Error("Set RENDER_API_URL to the Render web service URL in Vercel project settings.")
}

export const config = {
  rewrites: [
    { source: "/v1/:path*", destination: `${renderApiUrl}/v1/:path*` },
  ],
}
