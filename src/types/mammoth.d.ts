declare module 'mammoth' {
  interface MammothResult {
    value: string;
    messages: Array<{ type: string; message: string }>;
  }

  interface MammothOptions {
    styleMap?: string | string[];
    includeEmbeddedStyleMap?: boolean;
    includeDefaultStyleMap?: boolean;
    ignoreEmptyParagraphs?: boolean;
    convertImage?: unknown;
  }

  const mammoth: {
    convertToHtml: (
      input: { arrayBuffer: ArrayBuffer },
      options?: MammothOptions
    ) => Promise<MammothResult>;
    extractRawText: (input: { arrayBuffer: ArrayBuffer }) => Promise<MammothResult>;
    images: {
      imgElement: (
        fn: (image: {
          contentType: string;
          read: (encoding?: string) => Promise<string>;
        }) => Promise<{ src: string }>
      ) => unknown;
    };
  };

  export default mammoth;
}
