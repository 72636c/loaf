import * as v from 'valibot';

export const ApexDomain = v.pipe(
  v.string(),
  v.regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/iu, 'Invalid apex domain'),
);

export const Nameservers = v.pipe(
  v.array(
    v.pipe(
      v.string(),
      v.regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+\.?$/iu, 'Invalid nameserver'),
    ),
    'Missing nameservers',
  ),
  v.transform(
    (values) =>
      new Set(values.map((name) => name.toLowerCase().replace(/\.$/u, ''))),
  ),
);

const NumericDsField = v.pipe(
  v.union([v.string(), v.number()]),
  v.check(
    (field) => /^\d+$/u.test(String(field)),
    'Invalid DS key tag, algorithm or digest type',
  ),
  v.transform(String),
);

export const DsRecord = v.object({
  keyTag: NumericDsField,
  alg: NumericDsField,
  digestType: NumericDsField,
  digest: v.pipe(
    v.string(),
    v.regex(/^[\da-f]+$/iu, 'Invalid DS digest'),
    v.transform((digest) => digest.toUpperCase()),
  ),
});

export type DsRecord = v.InferOutput<typeof DsRecord>;
