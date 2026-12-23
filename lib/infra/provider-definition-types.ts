type AdditionalField = {
  key: string;
  label: string;
  secret: boolean;
  required: boolean;
  placeholder?: string;
  description: string;
  links?: readonly { label: string; url: string }[];
};

export type AdditionalProvider = {
  id: string;
  title: string;
  description: string;
  feature: false;
  fields: readonly AdditionalField[];
};
