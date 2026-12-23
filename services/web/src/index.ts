const fetch = (): Response => {
  return new Response('Hello world');
};

export default { fetch } satisfies ExportedHandler;
