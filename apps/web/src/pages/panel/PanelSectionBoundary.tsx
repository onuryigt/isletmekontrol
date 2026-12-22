import { Alert, Button } from '@mui/material';
import { Component, type ReactNode } from 'react';
import { useLanguage } from '../../i18n';

type Props = { route: string; children: ReactNode };
type State = { route: string; failed: boolean };

function SectionNotice({ retry }: { retry: () => void }) {
  const { t } = useLanguage();
  return (
    <Alert severity="error" sx={{ flexWrap: 'wrap', alignItems: 'center' }}
      action={<Button color="inherit" onClick={retry}>{t('Tekrar dene')}</Button>}>
      {t('Bu bölüm açılamadı.')}
    </Alert>
  );
}

/** Menü çalışır kalır. Sağlıklı sayfada filtre değişikliği formu sıfırlamaz. */
export class PanelSectionBoundary extends Component<Props, State> {
  state: State = { route: this.props.route, failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  static getDerivedStateFromProps({ route }: Props, state: State) {
    return route === state.route ? null : { route, failed: false };
  }

  render() {
    if (this.state.failed) return <SectionNotice retry={() => this.setState({ failed: false })} />;
    return this.props.children;
  }
}
