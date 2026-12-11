import { createTheme } from '@mui/material/styles';

export const theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: '#4f5bd5' },
    secondary: { main: '#0f9d8a' },
    background: { default: '#f6f7fb', paper: '#ffffff' },
    text: { primary: '#1d2340', secondary: '#5b6280' },
  },
  shape: { borderRadius: 12 },
  typography: {
    fontFamily: '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    h4: { fontWeight: 700 },
    h5: { fontWeight: 700 },
    h6: { fontWeight: 600 },
    button: { textTransform: 'none', fontWeight: 600 },
  },
  components: {
    MuiButton: { defaultProps: { disableElevation: true } },
    MuiCard: { defaultProps: { variant: 'outlined' } },
    MuiPaper: { styleOverrides: { outlined: { borderColor: '#e6e8f2' } } },
    MuiTextField: { defaultProps: { fullWidth: true, size: 'medium' } },
    MuiAppBar: { defaultProps: { elevation: 0, color: 'inherit' } },
  },
});
