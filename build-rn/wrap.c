#include "rnnoise.h"
static float data[480];
static DenoiseState *state;
float *init(void){state=rnnoise_create(0);return data;}
void run(void){rnnoise_process_frame(state,data,data);}
