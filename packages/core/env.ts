import * as v from 'valibot';

const Environment = v.picklist(['prd', 'stg']);

export type Environment = v.InferOutput<typeof Environment>;

export const isEnvironment = (value: unknown): value is Environment =>
  v.is(Environment, value);
