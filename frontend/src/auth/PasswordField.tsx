import { type Ref, useState } from "react";
import { Icon } from "../components/Icon";
import { generatePassword, PASSWORD_RULES } from "../lib/password";

interface Props {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  // True when choosing a password: rules and the generator make no sense
  // when typing an existing one to log in.
  choosing: boolean;
  placeholder: string;
  onSuggested?: () => void;
  inputRef?: Ref<HTMLInputElement>;
}

export function PasswordField({ id, label, value, onChange, choosing, placeholder, onSuggested, inputRef }: Props) {
  const [visible, setVisible] = useState(false);

  const suggest = () => {
    onChange(generatePassword());
    setVisible(true); // they need to see it
    onSuggested?.();
  };

  return (
    <>
      <div className="pw-head">
        <label htmlFor={id}>{label}</label>
        {choosing && <button type="button" className="pw-suggest" onClick={suggest}>Suggest a strong one</button>}
      </div>
      <div className="pw-wrap">
        {/* autocomplete tells the password manager whether to offer an
            existing password or to generate and save a new one. */}
        <input id={id} ref={inputRef} name="password" type={visible ? "text" : "password"}
          autoComplete={choosing ? "new-password" : "current-password"} placeholder={placeholder}
          value={value} onChange={(e) => onChange(e.target.value)} />
        <button type="button" className="pw-eye" aria-label={visible ? "Hide password" : "Show password"}
          onClick={() => setVisible(!visible)}>
          <Icon name={visible ? "eye-off" : "eye"} />
        </button>
      </div>
      {choosing && (
        <div className="pw-rules">
          {PASSWORD_RULES.map(([rule, test]) => (
            <span key={rule} className={`pw-rule ${test(value) ? "ok" : ""}`}>
              <Icon name={test(value) ? "check" : "x"} />{rule}
            </span>
          ))}
        </div>
      )}
    </>
  );
}
