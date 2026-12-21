import { networks, poolLabel, pools, venueLabel, type Network, type Pool } from '../pool-data';

export function NetworkPicker({ network, onChange, label = 'Network', exclude }: {
  network: Network;
  onChange: (network: Network) => void;
  label?: string;
  exclude?: Network['id'];
}) {
  return (
    <label className="field"><span className="field-label">{label}</span>
      <span className="select-control">
        <select className="field-control" value={network.id} onChange={event => {
          const option = networks.find(item => item.id === event.target.value);
          if (option) onChange(option);
        }}>
          {networks.map(option => (
            <option key={option.id} value={option.id} disabled={option.id === exclude}>{option.name}</option>
          ))}
        </select>
      </span>
    </label>
  );
}

export function PresetPicker({ pool, network, onChange }: {
  pool: Pool;
  network: Network;
  onChange: (pool: Pool) => void;
}) {
  const presets = pools.filter(preset => preset.network === network.id);
  const isPreset = presets.some(preset => preset.id === pool.id);
  return (
    <label className="field"><span className="field-label">Preset pools</span>
      <span className="select-control">
        <select className="field-control" value={isPreset ? pool.id : ''} onChange={event => {
          const option = presets.find(item => item.id === event.target.value);
          if (option) onChange(option);
        }}>
          {!isPreset && <option value="" disabled>Choose a preset</option>}
          {presets.map(option => <option key={option.id} value={option.id}>
            {poolLabel(option)} · {option.fee ? `${option.fee} fee` : venueLabel(option)}
          </option>)}
        </select>
      </span>
    </label>
  );
}
