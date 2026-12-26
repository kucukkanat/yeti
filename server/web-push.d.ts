/** The little of web-push that is used here. */
declare module 'web-push' {
  const webpush: {
    generateVAPIDKeys(): { publicKey: string; privateKey: string };
    sendNotification(
      subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
      payload: string,
      options: { vapidDetails: { subject: string; publicKey: string; privateKey: string }; TTL: number; timeout: number; urgency?: string; topic?: string },
    ): Promise<{ statusCode: number }>;
  };
  export default webpush;
}
