import { isEnvironment } from '@loaf/core/env';

const handleRequest = (request: Request, env: Env): Response => {
  if (request.headers.get('Early-Data') === '1') {
    return new Response(null, { status: 425 });
  }

  if (!isEnvironment(env.ENVIRONMENT)) {
    throw new Error(
      `Unexpected ENVIRONMENT: ${JSON.stringify(env.ENVIRONMENT)}`,
    );
  }

  return new Response(`Hello world (${env.ENVIRONMENT})`);
};

const fetch = (request: Request, env: Env): Response => {
  try {
    return handleRequest(request, env);
  } catch (error) {
    console.error(error);
    return new Response(null, { status: 500 });
  }
};

export default { fetch } satisfies ExportedHandler<Env>;
