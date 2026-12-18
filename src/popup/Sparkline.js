import { computed, ref } from 'vue';
import { formatBytes, sparklineGeometry } from '../shared/download-view.js';

const WIDTH = 96;
const HEIGHT = 24;
const PAD = 3;

export default {
  props: { history: { type: Array, required: true } },
  setup(props) {
    const svg = ref(null);
    const scrubIndex = ref(-1);

    const geometry = computed(() => sparklineGeometry(props.history, WIDTH, HEIGHT, PAD));
    const active = computed(() => props.history.some(speed => speed > 0));
    const color = computed(() => (active.value ? '#3B82F6' : '#9CA3AF'));
    const scrubPoint = computed(() => {
      const index = scrubIndex.value;
      return index >= 0 && index < geometry.value.points.length ? geometry.value.points[index] : null;
    });
    const currentSpeed = computed(() => props.history[props.history.length - 1] || 0);

    const label = computed(() => {
      if (scrubPoint.value) return formatBytes(props.history[scrubIndex.value]) + '/s';
      if (currentSpeed.value === 0) return '待机中';
      let trend = '';
      const previous = props.history[props.history.length - 2];
      if (previous !== undefined) {
        if (currentSpeed.value > previous * 1.1) trend = ' ↑';
        else if (currentSpeed.value < previous * 0.9) trend = ' ↓';
      }
      return formatBytes(currentSpeed.value) + '/s' + trend;
    });
    const labelClass = computed(() => (currentSpeed.value === 0 ? 'text-gray-400' : 'text-blue-500 font-bold'));

    function scrub(event) {
      const rect = svg.value.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      scrubIndex.value = Math.round(ratio * (props.history.length - 1));
    }

    function clearScrub() {
      scrubIndex.value = -1;
    }

    return { svg, geometry, active, color, scrubPoint, label, labelClass, scrub, clearScrub };
  },
  template: `
    <div class="download-stats relative flex items-center">
      <div class="relative h-8 w-24 flex-shrink-0 ml-2 cursor-pointer">
        <svg id="downloadHeartbeat" ref="svg" class="block h-6 w-full" viewBox="0 0 96 24" preserveAspectRatio="none" aria-hidden="true"
          @pointermove="scrub" @pointerdown="scrub" @pointerleave="clearScrub">
          <defs>
            <linearGradient id="heartbeatGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#3B82F6" stop-opacity="0.35"></stop>
              <stop offset="100%" stop-color="#3B82F6" stop-opacity="0"></stop>
            </linearGradient>
          </defs>
          <path id="heartbeatArea" :d="geometry.area" fill="url(#heartbeatGradient)" :opacity="active ? 1 : 0.4"></path>
          <path id="heartbeatLine" :d="geometry.line" fill="none" :stroke="color" stroke-width="1.5" stroke-linecap="round"
            stroke-linejoin="round" vector-effect="non-scaling-stroke"></path>
          <line v-if="scrubPoint" :x1="scrubPoint.x" y1="1" :x2="scrubPoint.x" y2="23" stroke="#CBD5E1"
            stroke-width="1" vector-effect="non-scaling-stroke"></line>
          <circle v-if="scrubPoint" :cx="scrubPoint.x" :cy="scrubPoint.y" r="2" :fill="color"></circle>
        </svg>
        <div id="speedTooltip"
          class="absolute top-0 right-0 transform -translate-y-[120%] px-2 py-1 bg-gray-800 text-white text-xs rounded shadow-md pointer-events-none whitespace-nowrap z-10">
          <span id="downloadSpeed" :class="labelClass">{{ label }}</span>
        </div>
      </div>
    </div>
  `
};
