import Document, {
  Html,
  Head,
  Main,
  NextScript,
  type DocumentContext,
  type DocumentInitialProps,
} from 'next/document';

import { NONCE_HEADER } from '../lib/csp';

interface FireBimDocumentProps extends DocumentInitialProps {
  nonce?: string;
}

/** Puts the request's CSP nonce (set by src/proxy.ts) on Next's own script and style tags. */
export default class FireBimDocument extends Document<FireBimDocumentProps> {
  static async getInitialProps(context: DocumentContext): Promise<FireBimDocumentProps> {
    const initialProps = await Document.getInitialProps(context);
    const header = context.req?.headers?.[NONCE_HEADER];
    return { ...initialProps, nonce: typeof header === 'string' ? header : undefined };
  }

  render() {
    const { nonce } = this.props;
    return (
      <Html lang="en">
        <Head nonce={nonce} />
        <body className="antialiased">
          <Main />
          <NextScript nonce={nonce} />
        </body>
      </Html>
    );
  }
}
